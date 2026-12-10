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

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

let tokenCache = { value: '', expiresAt: 0 };

async function fetchJsonWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const result = await response.json();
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
      const html = await response.text();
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
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': mime['.json'] });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 10 * 1024 * 1024) reject(new Error('请求内容超过 10MB'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error('请求内容不是有效 JSON')); }
    });
    req.on('error', reject);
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
  if (!response.ok || result.errcode) throw new Error(result.errmsg || '获取公众号 access_token 失败');
  tokenCache = { value: result.access_token, expiresAt: Date.now() + (result.expires_in - 180) * 1000 };
  return tokenCache.value;
}

async function callWechat(apiPath, payload) {
  const token = await getAccessToken();
  const { response, result } = await fetchJsonWithTimeout(`https://api.weixin.qq.com/cgi-bin/${apiPath}?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload)
  });
  if (!response.ok || result.errcode) {
    const error = new Error(result.errmsg || '公众号接口调用失败');
    error.details = result;
    throw error;
  }
  return result;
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
    const required = ['title', 'content', 'thumbMediaId'];
    const missing = required.filter(key => !article[key]);
    if (missing.length) return sendJson(res, 400, { error: `缺少必填项：${missing.join(', ')}` });
    const result = await callWechat('draft/add', {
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
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/wechat/publish' && req.method === 'POST') {
    const { mediaId } = await readBody(req);
    if (!mediaId) return sendJson(res, 400, { error: '缺少草稿 mediaId' });
    const result = await callWechat('freepublish/submit', { media_id: mediaId });
    return sendJson(res, 200, result);
  }

  return sendJson(res, 404, { error: '接口不存在' });
}

function serveFile(res, pathname) {
  const requestPath = pathname === '/' ? '/index.html' : pathname;
  const sharedArticleScript = pathname === '/shared/article-html.js';
  const filePath = sharedArticleScript ? path.join(__dirname, 'extension/lib/article-html.js')
    : path.normalize(path.join(PUBLIC_DIR, requestPath));
  if (!sharedArticleScript && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) return sendJson(res, 403, { error: '禁止访问' });
  fs.readFile(filePath, (error, data) => {
    if (error) {
      if (error.code === 'ENOENT') return sendJson(res, 404, { error: '页面不存在' });
      return sendJson(res, 500, { error: '读取页面失败' });
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (pathname.startsWith('/api/')) await handleApi(req, res, pathname);
    else serveFile(res, pathname);
  } catch (error) {
    console.error(error);
    sendJson(res, error.status || 500, { error: error.message || '服务暂时不可用', details: error.details });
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
  server,
  startServer
};
