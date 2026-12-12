const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('parse5');
const ArticleHtml = require('./extension/lib/article-html.js');

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const ALLOWED_IMPORT_HOST = 'mp.weixin.qq.com';
const UPSTREAM_TIMEOUT_MS = 15000;
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const BODY_TIMEOUT_MS = 15000;

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

let tokenCache = { value: '', expiresAt: 0 };
let tokenRequest = null;

async function fetchJsonWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const bytes = await response.arrayBuffer();
    let result;
    try {
      // Fetch's JSON decoder replaces malformed UTF-8. A repaired identifier
      // must never become a credential or a confirmed state-changing receipt.
      result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      const error = new Error('微信接口响应不是有效的 UTF-8 JSON，未确认接口结果');
      error.status = 502;
      throw error;
    }
    return { response, result };
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeoutError = new Error('微信接口响应超时，请稍后重试');
      timeoutError.status = 504;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

async function readImportBytes(response) {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) { complete = true; break; }
      size += value.byteLength;
      if (size > MAX_IMPORT_BYTES) {
        const error = new Error('原文内容过大（最多 10 MiB），已停止读取');
        error.status = 502;
        throw error;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } finally {
    if (!complete) {
      try { await reader.cancel(); } catch { /* Preserve the read/size error. */ }
    }
    reader.releaseLock();
  }
}

async function fetchAllowedImport(initialUrl) {
  let currentUrl = new URL(initialUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
      const response = await fetch(currentUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 MoliStudio/0.1' },
        redirect: 'manual',
        signal: controller.signal
      });
      if (response.status >= 300 && response.status < 400) {
        // Manual redirects leave a live body; release it before the next hop.
        await response.body?.cancel();
        if (redirectCount === 5) {
          const error = new Error('原文跳转次数过多，已停止读取');
          error.status = 502;
          throw error;
        }
        const locationHeader = response.headers.get('location');
        if (!locationHeader) {
          const error = new Error('无法安全验证原文跳转，已停止读取');
          error.status = 502;
          throw error;
        }
        const nextUrl = new URL(locationHeader, currentUrl);
        if (nextUrl.protocol !== 'https:' || nextUrl.hostname !== ALLOWED_IMPORT_HOST) {
          const error = new Error('原文跳转到了未授权域名，已为安全起见停止读取');
          error.status = 502;
          throw error;
        }
        currentUrl = nextUrl;
        continue;
      }
      const finalUrl = new URL(response.url || currentUrl);
      if (finalUrl.protocol !== 'https:' || finalUrl.hostname !== ALLOWED_IMPORT_HOST) {
        const error = new Error('原文跳转到了未授权域名，已为安全起见停止读取');
        error.status = 502;
        throw error;
      }
      const bytes = await readImportBytes(response);
      let html;
      try { html = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch {
        const error = new Error('原文编码无效，未导入；请检查原文后重试');
        error.status = 502;
        throw error;
      }
      return { response, finalUrl, html };
    }
    throw new Error('原文跳转处理失败');
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeoutError = new Error('微信接口响应超时，请稍后重试');
      timeoutError.status = 504;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    // Also close unread bodies when URL validation or text consumption fails.
    controller.abort();
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': mime['.json'] });
  res.end(JSON.stringify(body));
}

function readBody(req, { maxBytes = MAX_BODY_BYTES, timeoutMs = BODY_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let received = 0;
    let settled = false;
    let timer;
    const bodyError = (message, status, closeConnection = false) => Object.assign(new Error(message), { status, closeConnection });
    const cleanup = () => {
      clearTimeout(timer);
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('aborted', onAborted);
      req.removeListener('error', onError);
    };
    const fail = error => {
      if (settled) return;
      settled = true;
      cleanup();
      chunks.length = 0;
      req.pause();
      // An aborted/destroyed request can emit an error after its abort event.
      req.once('error', () => {});
      reject(error);
    };
    const onData = chunk => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (buffer.length > maxBytes - received) {
        fail(bodyError('请求内容超过 10MB', 413, true));
        return;
      }
      received += buffer.length;
      chunks.push(buffer);
    };
    const onEnd = () => {
      if (settled) return;
      try {
        // Decode after joining byte chunks so split UTF-8 characters survive.
        const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, received));
        const body = text ? JSON.parse(text) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('object required');
        settled = true;
        cleanup();
        chunks.length = 0;
        resolve(body);
      } catch {
        fail(bodyError('请求内容不是有效的 JSON 对象', 400));
      }
    };
    const onAborted = () => fail(bodyError('请求上传已中断', 400, true));
    const onError = () => fail(bodyError('请求上传失败', 400, true));
    if (Number(req.headers['content-length']) > maxBytes) {
      fail(bodyError('请求内容超过 10MB', 413, true));
      return;
    }
    timer = setTimeout(() => fail(bodyError('请求上传超过 15 秒，请重试', 408, true)), timeoutMs);
    req.on('data', onData);
    req.once('end', onEnd);
    req.once('aborted', onAborted);
    req.once('error', onError);
  });
}

function attribute(node, name) {
  return node.attrs?.find(item => item.name === name)?.value || '';
}

function findNode(root, predicate) {
  const pending = [root];
  while (pending.length) {
    const node = pending.pop();
    if (predicate(node)) return node;
    for (let index = (node.childNodes?.length || 0) - 1; index >= 0; index -= 1) pending.push(node.childNodes[index]);
  }
  return null;
}

function nodeText(root) {
  let text = '';
  if (root) findNode(root, node => {
    if (node.nodeName === '#text') text += node.value;
    return false;
  });
  return text.trim();
}

function getMeta(document, property) {
  const node = findNode(document, item => item.tagName === 'meta'
    && (attribute(item, 'property') || attribute(item, 'name')).toLowerCase() === property);
  return node ? attribute(node, 'content').trim() : '';
}

function extractWechatArticle(html, url) {
  const document = parse(html);
  const contentNode = findNode(document, node => attribute(node, 'id') === 'js_content');
  if (!contentNode) throw new Error('未识别到公众号正文，链接可能已失效或需要验证');
  const content = ArticleHtml.sanitizeContent(contentNode, { baseUrl: url, requireContent: true });
  const title = getMeta(document, 'og:title')
    || nodeText(findNode(document, node => attribute(node, 'id') === 'activity-name'))
    || '转载文章';
  const author = getMeta(document, 'og:article:author')
    || nodeText(findNode(document, node => attribute(node, 'id') === 'js_name'));
  const cover = ArticleHtml.safeUrl(getMeta(document, 'og:image'), url);
  const digest = getMeta(document, 'og:description');
  return { title, author, cover, digest, content, sourceUrl: url };
}

async function getAccessToken() {
  if (tokenCache.value && Date.now() < tokenCache.expiresAt) return tokenCache.value;
  if (tokenRequest) return tokenRequest;
  tokenRequest = (async () => {
    const appId = process.env.WECHAT_APP_ID;
    const secret = process.env.WECHAT_APP_SECRET;
    if (!appId || !secret) {
      const error = new Error('服务端尚未配置 WECHAT_APP_ID 和 WECHAT_APP_SECRET');
      error.status = 503;
      throw error;
    }
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
    url.searchParams.set('grant_type', 'client_credential');
    url.searchParams.set('appid', appId);
    url.searchParams.set('secret', secret);
    const { response, result } = await fetchJsonWithTimeout(url, { redirect: 'error' });
    if (!response.ok || result?.errcode) throw new Error(result?.errmsg || '获取公众号 access_token 失败');
    const now = Date.now();
    const lifetime = result?.expires_in;
    // Do not pass undefined credentials to a state-changing API or retain a
    // malformed success. A short valid lifetime still gets a bounded margin.
    const expiresAt = now + (lifetime - Math.min(180, lifetime / 2)) * 1000;
    if (!result || Array.isArray(result) || typeof result.access_token !== 'string'
      || !result.access_token.trim() || result.access_token !== result.access_token.trim()
      || !Number.isSafeInteger(lifetime) || lifetime <= 0
      || !Number.isSafeInteger(lifetime * 1000) || !Number.isSafeInteger(expiresAt)) {
      const error = new Error('公众号凭据响应不完整，未调用后续接口；请稍后重试');
      error.status = 502;
      throw error;
    }
    tokenCache = { value: result.access_token, expiresAt };
    return tokenCache.value;
  })();
  try { return await tokenRequest; }
  finally { tokenRequest = null; }
}

async function callWechat(apiPath, payload) {
  let token;
  try { token = await getAccessToken(); }
  catch (error) { error.writeOutcome = 'not_created'; throw error; }
  try {
    const { response, result } = await fetchJsonWithTimeout(`https://api.weixin.qq.com/cgi-bin/${apiPath}?access_token=${encodeURIComponent(token)}`, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload)
    });
    if (!response.ok || result.errcode) {
      // Only discard the credential that this rejected request actually used.
      // A late response must not evict a newer token acquired in the meantime.
      // Keep this write failed/unknown: refreshing never replays the request.
      if ([40001, 40014, 42001].includes(result?.errcode) && tokenCache.value === token) {
        tokenCache = { value: '', expiresAt: 0 };
      }
      const error = new Error(result.errmsg || '公众号接口调用失败');
      error.details = result;
      throw error;
    }
    return result;
  } catch (error) {
    // A write was attempted; no error is proof that nothing took effect.
    error.writeOutcome = 'unknown';
    throw error;
  }
}

function hasUnpairedSurrogate(value) {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xD800 && unit <= 0xDBFF) {
      const next = value.charCodeAt(++index);
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true;
    } else if (unit >= 0xDC00 && unit <= 0xDFFF) return true;
  }
  return false;
}

function articleInputError(article) {
  const required = ['title', 'content', 'thumbMediaId'];
  const missing = required.filter(key => !article[key] || (typeof article[key] === 'string' && !article[key].trim()));
  if (missing.length) return `缺少必填项：${missing.join(', ')}`;
  const textFields = [...required, 'author', 'digest', 'sourceUrl'];
  const wrongText = textFields.filter(key => article[key] != null && typeof article[key] !== 'string');
  if (wrongText.length) return `以下字段必须是文本：${wrongText.join(', ')}`;
  const wrongFlags = ['openComment', 'fansOnlyComment'].filter(key => {
    const value = article[key];
    return value != null && typeof value !== 'boolean' && value !== 0 && value !== 1;
  });
  if (wrongFlags.length) return `以下字段须为 true／false（兼容数字 0／1）：${wrongFlags.join(', ')}`;
  const incompleteText = textFields.filter(key => typeof article[key] === 'string' && hasUnpairedSurrogate(article[key]));
  if (incompleteText.length) return `以下字段含有不完整字符：${incompleteText.join(', ')}`;
  return '';
}

async function handleApi(req, res, pathname) {
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      wechatConfigured: Boolean(process.env.WECHAT_APP_ID && process.env.WECHAT_APP_SECRET)
    });
  }

  if (pathname === '/api/wechat/import' && req.method === 'POST') {
    const { url } = await readBody(req);
    let parsed;
    try { parsed = new URL(url); }
    catch { return sendJson(res, 400, { error: '请输入有效的公众号文章链接' }); }
    if (parsed.protocol !== 'https:' || parsed.hostname !== ALLOWED_IMPORT_HOST) {
      return sendJson(res, 400, { error: '目前仅支持 https://mp.weixin.qq.com 的文章链接' });
    }
    const { response, finalUrl, html } = await fetchAllowedImport(parsed);
    if (!response.ok) return sendJson(res, 502, { error: `读取原文失败（${response.status}）` });
    return sendJson(res, 200, extractWechatArticle(html, finalUrl.toString()));
  }

  if (pathname === '/api/wechat/draft' && req.method === 'POST') {
    const article = await readBody(req);
    const inputError = articleInputError(article);
    if (inputError) return sendJson(res, 400, { error: inputError, draftOutcome: 'not_created' });
    let result;
    try {
      result = await callWechat('draft/add', {
        articles: [{
          article_type: 'news',
          title: article.title,
          author: article.author || '',
          digest: article.digest || '',
          content: article.content,
          content_source_url: article.sourceUrl || '',
          thumb_media_id: article.thumbMediaId,
          need_open_comment: article.openComment ? 1 : 0,
          only_fans_can_comment: article.fansOnlyComment ? 1 : 0
        }]
      });
    } catch (error) {
      error.draftOutcome = error.writeOutcome || 'unknown';
      throw error;
    }
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/wechat/publish' && req.method === 'POST') {
    const { mediaId } = await readBody(req);
    if (!mediaId || (typeof mediaId === 'string' && !mediaId.trim())) return sendJson(res, 400, { error: '缺少草稿 mediaId' });
    if (typeof mediaId !== 'string') return sendJson(res, 400, { error: '草稿 mediaId 必须是文本' });
    if (hasUnpairedSurrogate(mediaId)) return sendJson(res, 400, { error: '草稿 mediaId 含有不完整字符' });
    const result = await callWechat('freepublish/submit', { media_id: mediaId });
    const publishId = result?.publish_id;
    if (!result || typeof result !== 'object' || Array.isArray(result)
      || !((typeof publishId === 'string' && publishId.trim() && publishId === publishId.trim())
        || (Number.isSafeInteger(publishId) && publishId >= 0))) {
      return sendJson(res, 502, { error: '未收到有效的发布任务标识' });
    }
    return sendJson(res, 200, result);
  }

  return sendJson(res, 404, { error: '接口不存在' });
}

function serveFile(res, pathname) {
  const requestPath = pathname === '/' ? '/index.html' : pathname;
  const sharedScripts = {
    '/shared/text-file.js': 'extension/lib/text-file.js',
    '/shared/article-html.js': 'extension/lib/article-html.js',
    '/shared/markdown-it.js': 'extension/lib/vendor/markdown-it.umd.min.js',
    '/shared/markdown-it.umd.min.js.map': 'extension/lib/vendor/markdown-it.umd.min.js.map',
    '/shared/inline-markdown.js': 'extension/lib/inline-markdown.js'
  };
  const sharedScript = Object.hasOwn(sharedScripts, pathname) ? sharedScripts[pathname] : null;
  const filePath = sharedScript ? path.join(__dirname, sharedScript)
    : path.normalize(path.join(PUBLIC_DIR, requestPath));
  if (!sharedScript && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) return sendJson(res, 403, { error: '禁止访问' });
  fs.readFile(filePath, (error, data) => {
    if (error) {
      if (error.code === 'ENOENT') return sendJson(res, 404, { error: '页面不存在' });
      return sendJson(res, 500, { error: '读取页面失败' });
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

function requestError(message, status) {
  return Object.assign(new Error(message), { status, closeConnection: true });
}

function normalizeHostname(value) {
  const host = String(value || '').toLowerCase().replace(/^\[|\]$/g, '');
  return host.startsWith('::ffff:') ? host.slice(7) : host;
}

function requestUrl(req) {
  const protocol = req.socket.encrypted ? 'https:' : 'http:';
  let base;
  try {
    if (!req.headers.host) throw new Error('Host required');
    base = new URL(`${protocol}//${req.headers.host}`);
    if (base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
      throw new Error('Invalid authority');
    }
  } catch {
    throw requestError('无效的请求 Host', 400);
  }
  const localAddress = normalizeHostname(req.socket.localAddress);
  const allowedHosts = new Set([localAddress]);
  if (localAddress === '::1' || localAddress.startsWith('127.')) {
    for (const host of ['localhost', '127.0.0.1', '::1']) allowedHosts.add(host);
  }
  const configuredHost = normalizeHostname(HOST);
  if (configuredHost && !['0.0.0.0', '::'].includes(configuredHost)) allowedHosts.add(configuredHost);
  const port = Number(base.port || (protocol === 'https:' ? 443 : 80));
  if (!allowedHosts.has(normalizeHostname(base.hostname)) || port !== req.socket.localPort) {
    throw requestError('请求 Host 与当前编辑台地址不一致', 403);
  }
  let url;
  try { url = new URL(req.url, base); }
  catch { throw requestError('无效的请求地址', 400); }
  if (url.origin !== base.origin) throw requestError('请求地址与当前编辑台不一致', 400);
  return url;
}

function requireApiSource(req, url) {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite && !['same-origin', 'none'].includes(fetchSite)) {
    throw requestError('请求来源与当前编辑台不一致', 403);
  }
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== url.origin) {
    throw requestError('请求来源与当前编辑台不一致', 403);
  }
  if (origin === undefined && req.headers.referer) {
    let refererOrigin;
    try { refererOrigin = new URL(req.headers.referer).origin; }
    catch { throw requestError('无效的请求来源', 403); }
    if (refererOrigin !== url.origin) throw requestError('请求来源与当前编辑台不一致', 403);
  }
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') throw requestError('请求必须使用 application/json', 415);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = requestUrl(req);
    if (url.pathname.startsWith('/api/')) {
      requireApiSource(req, url);
      await handleApi(req, res, url.pathname);
    } else serveFile(res, url.pathname);
  } catch (error) {
    if (!error.status || error.status >= 500) console.error(error);
    if (res.destroyed || req.aborted) return;
    if (res.headersSent) { res.destroy(); return; }
    if (error.closeConnection) {
      res.setHeader('Connection', 'close');
      res.once('finish', () => req.destroy());
    }
    sendJson(res, error.status || 500, { error: error.message || '服务暂时不可用', details: error.details, draftOutcome: error.draftOutcome });
  }
});

function startServer(port = PORT, host = HOST) {
  return server.listen(port, host, () => {
    const address = server.address();
    console.log(`墨流编辑台已启动：http://localhost:${address.port}`);
  });
}

if (require.main === module) startServer();

module.exports = {
  extractWechatArticle,
  fetchAllowedImport,
  fetchJsonWithTimeout,
  readBody,
  server,
  startServer
};
