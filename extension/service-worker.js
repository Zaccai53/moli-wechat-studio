'use strict';

if (typeof importScripts === 'function') importScripts('settings-store.js', 'model-api.js', 'model-vault.js');
const settingsStoreApi = globalThis.MoliSettingsStore || require('./settings-store.js');
const settingsStore = settingsStoreApi.createSettingsStore(chrome.storage?.local);

const modelApi = globalThis.MoliModelApi || require('./model-api.js');
const modelVaultApi = globalThis.MoliModelVault || require('./model-vault.js');
const modelService = modelApi.createService({
  vault: modelVaultApi.createVault(globalThis.indexedDB),
  fetch: (...args) => fetch(...args),
  hasPermission: url => chrome.permissions.contains({ origins: [`${url.protocol}//${url.hostname}/*`] })
});
const MODEL_ACTIONS = new Set(['MOLI_MODEL_GET', 'MOLI_MODEL_SAVE', 'MOLI_MODEL_CLEAR', 'MOLI_MODEL_GENERATE', 'MOLI_MODEL_TEST']);

const ALLOWED_HOST = 'mp.weixin.qq.com';
const FETCH_TIMEOUT_MS = 15000;
const MAX_ARTICLE_BYTES = 10 * 1024 * 1024;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (MODEL_ACTIONS.has(message?.type)) {
    // Credentials and paid API requests are only available to our extension panel.
    if (!chrome.runtime.getURL || _sender?.id !== chrome.runtime.id || _sender?.url !== chrome.runtime.getURL('panel.html')) {
      sendResponse({ ok: false, error: '模型操作仅允许从墨流面板发起' });
      return true;
    }
    let operation;
    if (message.type === 'MOLI_MODEL_GET') operation = modelService.get().then(config => ({ config }));
    if (message.type === 'MOLI_MODEL_SAVE') operation = modelService.save(message.config, { expectedRevision: message.expectedRevision }).then(config => ({ config }));
    if (message.type === 'MOLI_MODEL_CLEAR') operation = modelService.clear({ expectedRevision: message.expectedRevision }).then(() => ({}));
    if (message.type === 'MOLI_MODEL_GENERATE') operation = modelService.generate(message.article, { expectedRevision: message.expectedRevision });
    if (message.type === 'MOLI_MODEL_TEST') operation = modelService.generate(null, { test: true, expectedRevision: message.expectedRevision });
    operation.then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: modelApi.errorMessage(error), errorCode: modelApi.errorCode(error) }));
    return true;
  }
  if (message?.type === 'MOLI_SAVE_SETTINGS') {
    settingsStore.save(message.patch)
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error.message || '默认设置保存失败' }));
    return true;
  }
  if (message?.type !== 'MOLI_FETCH_ARTICLE') return false;
  fetchArticle(message.url)
    .then(result => sendResponse({ ok: true, ...result }))
    .catch(error => sendResponse({ ok: false, error: error.message || '读取原文失败' }));
  return true;
});

async function readArticleHtml(response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0, complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) { complete = true; break; }
      size += value.byteLength;
      if (size > MAX_ARTICLE_BYTES) throw new Error('原文内容过大（最多 10 MiB），已停止读取');
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Error('原文编码无效，未导入；请检查原文后重试'); }
  } finally {
    if (!complete) {
      try { await reader.cancel(); } catch { /* Keep the read/size error. */ }
    }
    reader.releaseLock();
  }
}

async function fetchArticle(rawUrl) {
  let url;
  try { url = new URL(rawUrl); }
  catch { throw new Error('请输入有效的公众号文章链接'); }
  if (url.protocol !== 'https:' || url.hostname !== ALLOWED_HOST) {
    throw new Error('目前仅支持 https://mp.weixin.qq.com 的文章链接');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let currentUrl = url;
    let response;
    for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
      response = await fetch(currentUrl.toString(), {
        credentials: 'include',
        redirect: 'manual',
        signal: controller.signal
      });
      if (response.status < 300 || response.status >= 400) break;
      await response.body?.cancel();
      if (redirectCount === 5) throw new Error('原文跳转次数过多，已停止读取');
      const locationHeader = response.headers.get('location');
      if (!locationHeader) throw new Error('无法安全验证原文跳转，已停止读取');
      const nextUrl = new URL(locationHeader, currentUrl);
      if (nextUrl.protocol !== 'https:' || nextUrl.hostname !== ALLOWED_HOST) {
        throw new Error('原文跳转到了未授权域名，已为安全起见停止读取');
      }
      currentUrl = nextUrl;
    }
    const finalUrl = new URL(response.url || currentUrl.toString());
    if (finalUrl.protocol !== 'https:' || finalUrl.hostname !== ALLOWED_HOST) {
      throw new Error('原文跳转到了未授权域名，已为安全起见停止读取');
    }
    if (!response.ok) throw new Error(`读取原文失败（HTTP ${response.status}）`);
    const html = await readArticleHtml(response);
    if (html.includes('secitptpage/verify') || html.includes('当前环境异常')) {
      throw new Error('微信拦截了公开页面直读，请改用“公众号原生转载”搜索');
    }
    if (!html.includes('js_content')) throw new Error('页面中未找到公众号正文，链接可能已失效或需要验证');
    return { html, finalUrl: finalUrl.toString() };
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('读取原文超时，请稍后重试');
    throw error;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
