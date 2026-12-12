(function initMoliContentScript() {
  'use strict';

  if (window.top !== window || document.getElementById('moli-extension-host')) return;

  const host = document.createElement('div');
  host.id = 'moli-extension-host';
  const launcher = document.createElement('button');
  launcher.className = 'moli-launcher';
  launcher.type = 'button';
  launcher.textContent = '墨流';
  launcher.title = '打开墨流排版助手';
  const drawer = document.createElement('div');
  drawer.className = 'moli-drawer';
  const panel = document.createElement('iframe');
  panel.src = chrome.runtime.getURL('panel.html');
  panel.title = '墨流排版助手';
  const notice = document.createElement('div');
  notice.className = 'moli-host-notice';
  notice.setAttribute('role', 'status');
  drawer.append(panel);
  host.append(launcher, notice, drawer);
  document.documentElement.append(host);

  const pageUrl = new URL(location.href);
  const isHomePage = location.pathname === '/cgi-bin/home'
    || pageUrl.searchParams.get('t') === 'home/index';

  if (isHomePage) {
    host.classList.add('is-home');
    launcher.textContent = '墨流转载';
    launcher.title = '打开公众号转载，选中文章后自动进入墨流配置';
  }

  const SELECTORS = {
    titleEditor: [
      '#js_title_main .title-editor-overlay .ProseMirror[contenteditable="true"]',
      '.title-editor__input .ProseMirror[contenteditable="true"]'
    ],
    hiddenTitle: ['#title', 'textarea.js_article_title'],
    bodyEditor: [
      '#ueditor_0 .rich_media_content .ProseMirror[contenteditable="true"]',
      '#ueditor_0 .ProseMirror[contenteditable="true"]',
      '.editor-v-root .ProseMirror[contenteditable="true"]'
    ],
    author: ['#author', 'input.js_author'],
    digest: ['#js_description', 'textarea.js_desc'],
    sourceUrl: ['input.js_url[name="source_url"]', 'input[name="source_url"]'],
    nativeRepostTitle: ['.js_reprint_recommend_title'],
    nativeRepostContent: ['.js_reprint_recommend_content[contenteditable="true"]'],
    nativeRepostSource: ['#js_reprint_source'],
    nativeRepostTip: ['#js_reprint_article_tips'],
    nativeRepostDialog: ['.dialog_wrp.share_article_dialog'],
    nativeRepostEntry: [
      '.js_reprint',
      '.js_reprint_btn',
      '.js_reprint_entry',
      '[data-action="reprint"]',
      '[data-action="repost"]'
    ],
    newContentEntry: [
      '.js_add_appmsg',
      '.js_add_content',
      '[data-action="add-content"]'
    ],
    nativeRepostSearch: ['.share_article_dialog .js_search_input'],
    nativeRepostSearchButton: ['.share_article_dialog .js_search_btn'],
    save: ['#js_submit button', '#js_submit'],
    publish: ['#js_send button', '#js_send']
  };

  function findFirst(names, root = document) {
    for (const selector of names) {
      const node = root.querySelector(selector);
      if (node) return node;
    }
    return null;
  }

  let noticeTimer;
  function showHostNotice(message, error = false) {
    clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.classList.toggle('is-error', error);
    notice.classList.add('is-visible');
    noticeTimer = setTimeout(() => notice.classList.remove('is-visible'), 4200);
  }

  async function rememberRepostIntent() {
    if (!chrome.storage?.local) return;
    await chrome.storage.local.set({ moliPendingRepost: Date.now() });
  }

  async function consumeRepostIntent() {
    if (!chrome.storage?.local) return false;
    const stored = await chrome.storage.local.get('moliPendingRepost');
    const startedAt = Number(stored?.moliPendingRepost || 0);
    const active = startedAt > 0 && Date.now() - startedAt < 15 * 60 * 1000;
    if (startedAt) await chrome.storage.local.remove('moliPendingRepost');
    return active;
  }

  const PENDING_NATIVE_APPLY_KEY = 'moliPendingNativeApply';
  const PENDING_NATIVE_APPLY_TTL = 15 * 60 * 1000;
  const PENDING_PUBLIC_FALLBACK_KEY = 'moliPendingPublicFallback';
  let pendingNativeApplyMemory = null;
  let pendingNativeApplyRunning = false;
  let pendingNativeApplyGeneration = 0;
  let pendingNativeApplyCleared = false;
  let pendingNativeApplyWaitKey = '';
  let pendingNativeApplyExpiryTimer;
  let pendingNativeApplyRetryTimer;
  let pendingNativeStateWrites = Promise.resolve();
  let pendingActionTimer;
  let pendingPublicFallbackMemory = null;
  let pendingPublicFallbackRunning = false;

  function activePendingNativeApply(record) {
    const startedAt = Number(record?.startedAt || 0);
    const age = Date.now() - startedAt;
    return startedAt > 0 && age >= 0 && age < PENDING_NATIVE_APPLY_TTL
      ? record
      : null;
  }

  async function rememberPendingNativeApply(payload) {
    const generation = ++pendingNativeApplyGeneration;
    const record = { startedAt: Date.now(), payload };
    pendingNativeApplyMemory = record;
    pendingNativeApplyCleared = false;
    pendingNativeApplyWaitKey = '';
    clearTimeout(pendingNativeApplyRetryTimer);
    armPendingNativeExpiry(record);
    if (chrome.storage?.local) await writePendingNativeState(async () => {
      try {
        await chrome.storage.local.set({ [PENDING_NATIVE_APPLY_KEY]: record });
      } catch {
        // Keep continuation working in this page if the full image cannot be
        // stored. Navigation still preserves text and reports the omitted image.
        const fallback = {
          startedAt: record.startedAt,
          payload: { ...payload, tailImage: null },
          tailImageOmitted: Boolean(payload.tailImage)
        };
        await chrome.storage.local.set({ [PENDING_NATIVE_APPLY_KEY]: fallback }).catch(() => {});
      }
    });
    if (generation === pendingNativeApplyGeneration) schedulePendingActions();
    return generation;
  }

  async function pendingNativeApply() {
    const memoryRecord = activePendingNativeApply(pendingNativeApplyMemory);
    if (memoryRecord) return memoryRecord;
    if (pendingNativeApplyCleared || !chrome.storage?.local) return null;
    const generation = pendingNativeApplyGeneration;
    const stored = await chrome.storage.local.get(PENDING_NATIVE_APPLY_KEY);
    if (generation !== pendingNativeApplyGeneration || pendingNativeApplyCleared) {
      return activePendingNativeApply(pendingNativeApplyMemory);
    }
    const record = activePendingNativeApply(stored?.[PENDING_NATIVE_APPLY_KEY]);
    if (record) return record;
    if (pendingNativeApplyMemory || stored?.[PENDING_NATIVE_APPLY_KEY]) {
      await clearPendingNativeApply();
      showHostNotice('自动增补待办已失效，请检查稿件后重新应用设置', true);
    }
    return null;
  }

  async function clearPendingNativeApply() {
    const generation = ++pendingNativeApplyGeneration;
    pendingNativeApplyMemory = null;
    pendingNativeApplyCleared = true;
    if (pendingNativeApplyWaitKey) notice.classList.remove('is-visible');
    pendingNativeApplyWaitKey = '';
    clearTimeout(pendingNativeApplyExpiryTimer);
    clearTimeout(pendingNativeApplyRetryTimer);
    if (chrome.storage?.local) await writePendingNativeState(() => chrome.storage.local.remove(PENDING_NATIVE_APPLY_KEY)).catch(() => {});
    return generation;
  }

  function writePendingNativeState(write) {
    const operation = pendingNativeStateWrites.then(write);
    pendingNativeStateWrites = operation.catch(() => {});
    return operation;
  }

  function armPendingNativeExpiry(record) {
    clearTimeout(pendingNativeApplyExpiryTimer);
    const remaining = PENDING_NATIVE_APPLY_TTL - (Date.now() - record.startedAt);
    pendingNativeApplyExpiryTimer = setTimeout(schedulePendingActions, Math.max(1, remaining + 1));
  }

  function schedulePendingActions() {
    clearTimeout(pendingActionTimer);
    pendingActionTimer = setTimeout(() => {
      maybeApplyPendingNativeRepost();
      maybeHandlePendingPublicFallback();
    }, 350);
  }

  async function storePendingPublicFallback(record) {
    pendingPublicFallbackMemory = record;
    if (!chrome.storage?.local) return;
    try {
      await chrome.storage.local.set({ [PENDING_PUBLIC_FALLBACK_KEY]: record });
    } catch {
      const fallback = {
        ...record,
        payload: { ...record.payload, tailImage: null },
        tailImageOmitted: Boolean(record.payload?.tailImage)
      };
      await chrome.storage.local.set({ [PENDING_PUBLIC_FALLBACK_KEY]: fallback }).catch(() => {});
    }
  }

  async function rememberPendingPublicFallback(payload) {
    await storePendingPublicFallback({ startedAt: Date.now(), payload, invalidOriginal: false });
  }

  async function pendingPublicFallback() {
    const memoryRecord = activePendingNativeApply(pendingPublicFallbackMemory);
    if (memoryRecord) return memoryRecord;
    if (!chrome.storage?.local) return null;
    const stored = await chrome.storage.local.get(PENDING_PUBLIC_FALLBACK_KEY);
    return activePendingNativeApply(stored?.[PENDING_PUBLIC_FALLBACK_KEY]);
  }

  async function clearPendingPublicFallback() {
    pendingPublicFallbackMemory = null;
    if (chrome.storage?.local) await chrome.storage.local.remove(PENDING_PUBLIC_FALLBACK_KEY).catch(() => {});
  }

  function openPanel(tab = '') {
    drawer.classList.add('is-open');
    if (!tab) return;
    const notifyPanel = () => panel.contentWindow?.postMessage({
      source: 'moli-host',
      event: 'OPEN_TAB',
      tab
    }, '*');
    notifyPanel();
    panel.addEventListener('load', notifyPanel, { once: true });
  }

  launcher.addEventListener('click', async () => {
    if (!isHomePage) {
      drawer.classList.toggle('is-open');
      return;
    }
    launcher.disabled = true;
    try {
      await rememberRepostIntent();
      await openNativeRepostDialog();
      showHostNotice('请选择要转载的文章；进入编辑页后会自动打开墨流配置');
    } catch (error) {
      if (chrome.storage?.local) await chrome.storage.local.remove('moliPendingRepost').catch(() => {});
      showHostNotice(error.message || '未能打开转载入口', true);
    } finally {
      launcher.disabled = false;
    }
  });

  function findBodyEditor() {
    const direct = findFirst(SELECTORS.bodyEditor);
    if (direct) return direct;
    for (const iframe of document.querySelectorAll('#edui1_iframeholder iframe, iframe[id^="ueditor_"]')) {
      try {
        const frameDocument = iframe.contentDocument;
        const editable = frameDocument?.querySelector('[contenteditable="true"]') || frameDocument?.body;
        if (editable) return editable;
      } catch { /* Older cross-origin iframe: no safe DOM access. */ }
    }
    return null;
  }

  function isVisible(element) {
    if (!element || !element.isConnected) return false;
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && !element.hidden
      && element.getClientRects().length > 0;
  }

  function clickWechatAction(element) {
    if (!element) return false;
    const link = element.closest?.('a[href]');
    const javascriptLink = link && /^\s*javascript:/i.test(link.getAttribute('href') || '');
    if (!javascriptLink) {
      element.click();
      return true;
    }
    const href = link.getAttribute('href');
    link.removeAttribute('href');
    try {
      element.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: element.ownerDocument.defaultView
      }));
    } finally {
      link.setAttribute('href', href);
    }
    return true;
  }

  function selectContents(element, position = 'replace') {
    const selection = element.ownerDocument.getSelection();
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    if (position === 'top') range.collapse(true);
    if (position === 'bottom') range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function pasteIntoEditable(element, html, text, options = {}) {
    if (!element) throw new Error('未找到公众号正文编辑器，请刷新页面后重试');
    const replace = options.replace !== false;
    const position = replace ? 'replace' : (options.position === 'top' ? 'top' : 'bottom');
    element.focus();
    selectContents(element, position);

    let handledByEditor = false;
    try {
      const transfer = new DataTransfer();
      transfer.setData('text/html', html);
      transfer.setData('text/plain', text);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true, cancelable: true, composed: true, clipboardData: transfer
      });
      handledByEditor = !element.dispatchEvent(pasteEvent);
    } catch { /* DataTransfer construction is unavailable in some Chrome versions. */ }

    if (!handledByEditor) {
      selectContents(element, position);
      const command = html ? 'insertHTML' : 'insertText';
      const value = html || text;
      if (!element.ownerDocument.execCommand(command, false, value)) {
        const safeValue = html || MoliMarkdown.escapeHtml(text);
        if (replace) element.innerHTML = safeValue;
        else element.insertAdjacentHTML(position === 'top' ? 'afterbegin' : 'beforeend', safeValue);
      }
      element.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        composed: true,
        inputType: 'insertFromPaste',
        data: text
      }));
    }
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function editableMatchesText(element, text) {
    const expected = normalizedText(text);
    return normalizedText(element?.textContent) === expected;
  }

  async function appendEditableVerified(element, html, text, options = {}) {
    const originalText = normalizedText(element.textContent);
    const originalImages = element.querySelectorAll('img').length;
    const originalPresent = () => (!originalText || normalizedText(element.textContent).includes(originalText))
      && element.querySelectorAll('img').length >= originalImages;
    const inserted = () => editorContainsText(element, text) && originalPresent();
    options.ensureCurrent?.();
    pasteIntoEditable(element, html, text, { replace: false, position: options.position });
    // A cancelled paste can be an asynchronous native upload/transaction. Wait
    // for actual content, but never replay an uncertain append automatically.
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      options.ensureCurrent?.();
      if (inserted()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    options.ensureCurrent?.();
    if (!inserted()) throw new Error(originalPresent()
      ? '正文增补未能确认，请检查当前稿件后手动重新应用'
      : '正文增补后未能确认原文完整，请检查当前稿件后手动处理');
  }

  async function waitForEditableText(element, text, timeout = 500, verifyStructure = () => true) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeout) {
      if (editableMatchesText(element, text) && verifyStructure(element)) return true;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return editableMatchesText(element, text) && verifyStructure(element);
  }

  async function replaceEditableVerified(element, html, text, failureMessage = '内容未能写入公众号编辑器，请刷新页面后重试', verifyStructure = () => true, ensureCurrent = () => {}) {
    ensureCurrent();
    pasteIntoEditable(element, html, text);
    if (await waitForEditableText(element, text, 500, verifyStructure)) { ensureCurrent(); return; }
    ensureCurrent();

    // Some WeChat editor states cancel the synthetic paste event without
    // applying its clipboard data. Retry at the editor root, then verify the
    // actual DOM instead of treating preventDefault() as proof of success.
    element.focus();
    selectContents(element, 'replace');
    element.ownerDocument.execCommand('insertHTML', false, html);
    if (!editableMatchesText(element, text) || !verifyStructure(element)) element.innerHTML = html;
    element.dispatchEvent(new InputEvent('input', {
      bubbles: true, composed: true, inputType: 'insertFromPaste', data: text
    }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    if (!await waitForEditableText(element, text, 500, verifyStructure)) {
      throw new Error(failureMessage);
    }
    ensureCurrent();
  }

  function markdownCodeVerifier(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const expected = [...template.content.querySelectorAll('pre')].map(node => node.textContent);
    return element => {
      const actual = [...element.querySelectorAll('pre')];
      // Chrome may keep the old first PRE as the insertion context when
      // replacing an article. Equal plain text alone misses nested code and
      // paragraphs absorbed into that code block on a second application.
      return actual.length === expected.length
        && actual.every((node, index) => node.textContent === expected[index]);
    };
  }

  function setNativeValue(element, value) {
    if (!element) return false;
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    setter ? setter.call(element, value) : (element.value = value);
    element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  async function waitForNativeValue(element, value, timeout = 500) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeout) {
      if (element?.value === value) return true;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return element?.value === value;
  }

  async function setNativeValueVerified(element, value, failureMessage) {
    if (!setNativeValue(element, value) || !await waitForNativeValue(element, value)) {
      throw new Error(failureMessage);
    }
  }

  async function setTitle(value) {
    if (!value) return;
    const title = MoliMarkdown.truncateText(value.trim(), 64);
    const editor = findFirst(SELECTORS.titleEditor);
    if (editor) {
      await replaceEditableVerified(editor, MoliMarkdown.escapeHtml(title), title, '标题未能写入公众号编辑器，请刷新页面后重试');
      return;
    }
    await setNativeValueVerified(findFirst(SELECTORS.hiddenTitle), title, '未找到可写入的公众号标题栏');
  }

  function currentTitle() {
    return findFirst(SELECTORS.titleEditor)?.textContent?.trim()
      || findFirst(SELECTORS.hiddenTitle)?.value?.trim()
      || '';
  }

  function transformedTitle(originalTitle, payload) {
    const original = String(originalTitle || '').trim();
    if (payload.titleMode === 'custom') {
      const custom = String(payload.customTitle || '').trim();
      if (!custom) throw new Error('选择自定义标题后，需要填写新标题');
      return MoliMarkdown.truncateText(custom, 64);
    }
    const prefix = '活动推荐 | ';
    return MoliMarkdown.truncateText(original.startsWith(prefix) ? original : `${prefix}${original}`, 64);
  }

  async function setArticleMetadata(payload) {
    if (payload.title) await setTitle(payload.title);
    if (payload.author) setNativeValue(findFirst(SELECTORS.author), MoliMarkdown.truncateText(payload.author, 8));
    if (payload.digest) setNativeValue(findFirst(SELECTORS.digest), MoliMarkdown.truncateText(payload.digest, 120));
    if (payload.sourceUrl) setNativeValue(findFirst(SELECTORS.sourceUrl), payload.sourceUrl);
  }

  function plainTextFromHtml(html) {
    return MoliArticleHtml.parseInertHtml(html).textContent || '';
  }

  function normalizedText(value) {
    return String(value || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, '').trim();
  }

  function editorContainsText(element, value) {
    const expected = normalizedText(value);
    return Boolean(expected) && normalizedText(element?.textContent).includes(expected);
  }

  function imageFingerprint(image) {
    const value = String(image?.dataUrl || '');
    if (!value) return '';
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function contentFingerprint(value) {
    const html = String(value || '');
    let hash = 2166136261;
    for (let index = 0; index < html.length; index += 1) {
      hash ^= html.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  // Preserve resource targets, their position in the text, and major document
  // structures while allowing editor wrappers and URL normalization.
  function importContentIdentity(root, { omit = null, baseUrl = root.baseURI || root.ownerDocument?.baseURI } = {}) {
    const tokens = [];
    const attribute = (node, name) => node.getAttribute ? node.getAttribute(name) : node.attrs?.find(item => item.name === name)?.value ?? null;
    const integer = (value, fallback) => {
      const parsed = parseInt(value, 10);
      return Number.isFinite(parsed) ? String(parsed) : fallback;
    };
    const url = value => {
      if (!value) return '';
      try { return new URL(value, baseUrl).href; } catch { return String(value); }
    };
    const structures = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD',
      'TABLE', 'TR', 'TD', 'TH', 'PRE', 'CODE', 'BLOCKQUOTE', 'HR']);
    const visit = node => {
      if (node === omit) return;
      if (node.nodeType === 3 || node.nodeName === '#text') {
        const text = String(node.nodeValue ?? node.value ?? '').replace(/[\s\u200B\uFEFF]/g, '');
        if (!text) return;
        if (tokens.at(-1)?.[0] === 'text') tokens[tokens.length - 1][1] += text;
        else tokens.push(['text', text]);
        return;
      }
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'IMG') {
        tokens.push(['image', url(attribute(node, 'src') || attribute(node, 'data-src')), attribute(node, 'alt') || '']);
        return;
      }
      const link = tag === 'A' && attribute(node, 'href') !== null;
      const structural = structures.has(tag);
      if (link) tokens.push(['link', url(attribute(node, 'href'))]);
      if (structural) {
        const details = tag === 'OL' ? [attribute(node, 'type') || '1', integer(attribute(node, 'start'), attribute(node, 'reversed') !== null
          ? String([...node.childNodes].filter(child => String(child.tagName).toUpperCase() === 'LI').length) : '1'), attribute(node, 'reversed') !== null]
          : tag === 'LI' ? [attribute(node, 'value') === null ? null : integer(attribute(node, 'value'), '0')]
            : ['TD', 'TH'].includes(tag) ? [integer(attribute(node, 'colspan'), '1'), integer(attribute(node, 'rowspan'), '1')] : [];
        tokens.push([tag, ...details]);
      }
      for (const child of node.childNodes || []) visit(child);
      if (structural) tokens.push(['end', tag]);
      if (link) tokens.push(['end', 'link']);
    };
    for (const child of root.childNodes || []) visit(child);
    return JSON.stringify(tokens);
  }

  function importContentVerifier(html, tailImage) {
    const expected = importContentIdentity(MoliArticleHtml.parseInertHtml(html));
    return element => importContentIdentity(element, { omit: matchingImage(element, tailImage) }) === expected;
  }

  function matchingImage(element, image, fingerprint = imageFingerprint(image)) {
    if (!element || !image?.dataUrl) return null;
    return [...element.querySelectorAll('img')].find(node => {
      const source = node.getAttribute('src') || node.getAttribute('data-src') || '';
      return source === image.dataUrl || node.dataset.moliImage === fingerprint;
    }) || null;
  }

  function editorContainsImage(element, image) {
    if (!element || !image?.dataUrl) return false;
    return Boolean(matchingImage(element, image));
  }

  function tailImageBlock(imageNode) {
    if (!imageNode) return null;
    const block = imageNode.closest('p, figure');
    // Text and other media belong to the article, so move only the image out of
    // a mixed paragraph. A dedicated image wrapper can move as one unit.
    return block && !normalizedText(block.textContent) && block.querySelectorAll('img').length === 1
      && !block.querySelector('video, audio, iframe, svg, object, [data-appid]') ? block : imageNode;
  }

  function moveTailImageToEnd(element, image, fingerprint) {
    const imageNode = matchingImage(element, image, fingerprint);
    const block = tailImageBlock(imageNode);
    if (!block) return false;
    if (block === element.lastElementChild) return false;
    element.append(block);
    element.dispatchEvent(new InputEvent('input', {
      bubbles: true, composed: true, inputType: 'insertFromPaste', data: null
    }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  async function applyMarkdown(payload, intent = editorWriteIntent) {
    const html = MoliMarkdown.render(payload.markdown, payload.options || {});
    if (!html.trim()) throw new Error('Markdown 内容为空');
    const body = findBodyEditor();
    if (!body) throw new Error('未找到公众号正文编辑器，请刷新页面后重试');
    const title = payload.title || MoliMarkdown.title(payload.markdown);
    const titleNode = () => findFirst(SELECTORS.titleEditor) || findFirst(SELECTORS.hiddenTitle);
    const read = node => !node ? null : 'value' in node ? node.value : node.innerHTML;
    const originalTitle = titleNode();
    const oldTitle = read(originalTitle);
    const watched = [];
    const watch = (node, current) => {
      const state = { node, current, value: read(node), changed: false };
      const changed = () => { state.changed = true; };
      node?.addEventListener('input', changed);
      node?.addEventListener('change', changed);
      state.release = () => {
        node?.removeEventListener('input', changed);
        node?.removeEventListener('change', changed);
      };
      watched.push(state);
      return state;
    };
    const unchanged = state => !state.changed && state.current() === state.node
      && read(state.node) === state.value;
    const author = watch(findFirst(SELECTORS.author), () => findFirst(SELECTORS.author));
    const digest = watch(findFirst(SELECTORS.digest), () => findFirst(SELECTORS.digest));
    const current = () => intent === editorWriteIntent && findBodyEditor() === body;
    const ensureCurrent = () => {
      if (!current()) throw new Error('编辑器或排版操作已更新，请检查当前稿件后重试');
    };
    let writtenTitle;
    try {
      // Keep title verification first: a rejected title must not replace body.
      ensureCurrent();
      if (title) {
        await setTitle(title);
        ensureCurrent();
        if (titleNode() !== originalTitle) throw new Error('标题栏已更新，请检查当前稿件后重试');
        writtenTitle = watch(originalTitle, titleNode);
      }
      try {
        await replaceEditableVerified(body, html, plainTextFromHtml(html),
          '排版内容未能完整写入公众号编辑器，请检查稿件后重试', markdownCodeVerifier(html), ensureCurrent);
      } catch (error) {
        if (writtenTitle && oldTitle !== writtenTitle.value) {
          if (!current() || !unchanged(writtenTitle)) {
            throw new Error(`${error.message}；标题已有新变化，未覆盖，请核对当前标题`);
          }
          // Exactly one restoration attempt, including an originally empty
          // title. Never replay while waiting: later user input takes priority.
          try {
            if ('value' in originalTitle) setNativeValue(originalTitle, oldTitle);
            else pasteIntoEditable(originalTitle, oldTitle, plainTextFromHtml(oldTitle));
            const startedAt = Date.now();
            while (Date.now() - startedAt < 500 && read(originalTitle) !== oldTitle) {
              if (!current() || titleNode() !== originalTitle) break;
              await new Promise(resolve => setTimeout(resolve, 50));
            }
            if (titleNode() !== originalTitle || read(originalTitle) !== oldTitle) {
              throw new Error('restore not confirmed');
            }
          } catch {
            throw new Error(`${error.message}；原标题恢复未能确认，请核对当前标题`);
          }
        }
        throw error;
      }
      ensureCurrent();
      const warnings = imageWarnings(html);
      // Fields edited or replaced during body verification belong to the newer
      // input, even when they were changed away and then back to the same text.
      for (const [field, value, limit, label] of [
        [author, payload.author, 8, '作者'], [digest, payload.digest, 120, '摘要']
      ]) {
        if (!value) continue;
        if (!unchanged(field)) { warnings.push(`${label}已有新变化，已保留，请核对`); continue; }
        setNativeValue(field.node, MoliMarkdown.truncateText(value, limit));
      }
      return { message: '排版内容已写入公众号编辑器', warnings };
    } finally {
      for (const state of watched) state.release();
    }
  }

  function getMeta(doc, property) {
    return doc.querySelector(`meta[property="${property}"], meta[name="${property}"]`)?.content?.trim() || '';
  }

  function sanitizeArticleContent(container, sourceUrl) {
    return MoliArticleHtml.sanitizeContent(container, { baseUrl: sourceUrl, requireContent: true });
  }

  function scriptString(html, variableName) {
    const escapedName = variableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = html.match(new RegExp(`(?:var\\s+)?${escapedName}\\s*=\\s*("(?:\\\\.|[^"\\\\])*")`));
    if (!match) return '';
    try { return JSON.parse(match[1]); }
    catch { return ''; }
  }

  function parseWechatArticle(html, sourceUrl) {
    const doc = MoliArticleHtml.parseInertHtml(html);
    const content = doc.querySelector('#js_content');
    if (!content) throw new Error('未识别到原文正文');
    const title = getMeta(doc, 'og:title')
      || doc.querySelector('#activity-name')?.textContent?.trim()
      || doc.querySelector('h1')?.textContent?.trim()
      || '转载文章';
    const publisher = doc.querySelector('#js_name')?.textContent?.trim()
      || scriptString(html, 'nickname')
      || getMeta(doc, 'og:article:author')
      || '';
    const author = doc.querySelector('#js_author_name, .rich_media_meta_text.rich_media_meta_nickname')?.textContent?.trim()
      || scriptString(html, 'author')
      || getMeta(doc, 'author')
      || publisher;
    const digest = getMeta(doc, 'og:description');
    const isOriginal = Boolean(doc.querySelector('#copyright_logo, #js_original_tag'))
      || /copyright_stat\s*=\s*["']?[1-9]/.test(html);
    return { title, author, publisher, digest, sourceUrl, isOriginal, content: sanitizeArticleContent(content, sourceUrl) };
  }

  function editorNote(text, label = '编者按') {
    if (!text?.trim()) return '';
    const escaped = MoliMarkdown.escapeHtml(text.trim()).replace(/\n/g, '<br>');
    return `<section style="margin:20px 0 26px;padding:18px 18px 18px 20px;color:#40505d;background:#edf8f8;border-left:3px solid #2f9aa5;font-family:PingFang SC,Microsoft YaHei,sans-serif;font-size:14px;line-height:1.8;"><strong style="display:block;margin-bottom:7px;color:#2f9aa5;font-size:12px;letter-spacing:0.12em;">${MoliMarkdown.escapeHtml(label)}</strong>${escaped}</section>`;
  }

  function attributionBlock(publisher, author) {
    const sourceName = String(publisher || '').trim();
    const authorName = String(author || '').trim();
    if (!sourceName && !authorName) return '';
    const source = MoliMarkdown.escapeHtml(sourceName || '原公众号');
    const writer = MoliMarkdown.escapeHtml(authorName || '原作者');
    return `<p data-moli-attribution="true" style="margin:18px 0 24px;padding:12px 15px;color:#52616d;background:#f2f6f7;border-radius:4px;font-family:PingFang SC,Microsoft YaHei,sans-serif;font-size:14px;line-height:1.8;">以下文章来源于<strong style="color:#2f7780;font-weight:700;">${source}</strong>，作者<strong style="color:#2f7780;font-weight:700;">${writer}</strong></p>`;
  }

  function isMoliAttributionBlock(element, expectedText) {
    if (!element || normalizedText(element.textContent) !== normalizedText(expectedText)) return false;
    const style = normalizedText(element.getAttribute('style'));
    const background = normalizedText(element.style.backgroundColor);
    return element.dataset.moliAttribution === 'true'
      || style.includes('background:#f2f6f7')
      || background === 'rgb(242,246,247)';
  }

  function platformAttributionPresent(bodyEditor, metadata, attributionText) {
    const publisher = normalizedText(metadata.publisher);
    if (!bodyEditor || !publisher) return false;
    const author = normalizedText(metadata.author);
    const matchesPlatformText = element => {
      if (isMoliAttributionBlock(element, attributionText)) return false;
      const text = normalizedText(element.textContent);
      const hasPublisher = text.includes(`文章来源于${publisher}`)
        || text.includes(`来源于${publisher}`);
      const hasAuthor = !author || text.includes(`作者${author}`);
      return hasPublisher && hasAuthor;
    };
    const blocks = bodyEditor.querySelectorAll('p, section, [data-reprint-source], [class*="reprint"]');
    if ([...blocks].some(matchesPlatformText)) return true;
    const moliBlocks = [...bodyEditor.querySelectorAll('p, section')]
      .filter(element => isMoliAttributionBlock(element, attributionText));
    return moliBlocks.length === 0 && matchesPlatformText(bodyEditor);
  }

  function removeDuplicateMoliAttribution(bodyEditor, attributionText) {
    const blocks = [...bodyEditor.querySelectorAll('p, section')]
      .filter(element => isMoliAttributionBlock(element, attributionText));
    if (!blocks.length) return false;
    blocks.forEach(element => element.remove());
    bodyEditor.dispatchEvent(new InputEvent('input', {
      bubbles: true, composed: true, inputType: 'deleteContent', data: null
    }));
    bodyEditor.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function dataUrlToFile(image) {
    if (!/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/]+={0,2}$/i.test(image?.dataUrl || '')) {
      throw new Error('尾图格式不受支持，请选择 PNG、JPEG、GIF 或 WebP 图片');
    }
    const [header, encoded] = image.dataUrl.split(',', 2);
    const mimeType = header.match(/^data:([^;]+)/i)?.[1] || image.type || 'image/png';
    const binary = atob(encoded || '');
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new File([bytes], image.name || 'moli-tail-image.png', { type: mimeType });
  }

  async function validatedTailImageFile(image) {
    if (!image?.dataUrl) return null;
    let file;
    try { file = dataUrlToFile(image); }
    catch { throw new Error('尾图数据或格式无效，请重新选择 PNG、JPEG、GIF 或 WebP 图片'); }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const header = (...values) => values.every((value, index) => bytes[index] === value);
    const format = file.type.toLowerCase();
    const signature = format === 'image/png' ? header(137, 80, 78, 71, 13, 10, 26, 10)
      : /image\/jpe?g/.test(format) ? header(255, 216, 255)
        : format === 'image/gif' ? ['GIF87a', 'GIF89a'].includes(String.fromCharCode(...bytes.slice(0, 6)))
          : format === 'image/webp' && header(82, 73, 70, 70) && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
    if (!signature) throw new Error('尾图内容与图片格式不符，请重新选择图片');
    await new Promise((resolve, reject) => {
      const preview = new Image();
      const finish = error => { clearTimeout(timer); preview.onload = null; preview.onerror = null; error ? reject(error) : resolve(); };
      const timer = setTimeout(() => finish(new Error('尾图读取超时，请重新选择图片')), 3000);
      preview.onload = () => finish(preview.naturalWidth > 0 ? null : new Error('尾图无法读取，请重新选择图片'));
      preview.onerror = () => finish(new Error('尾图无法读取，请重新选择图片'));
      preview.src = image.dataUrl;
    });
    return file;
  }

  async function pasteImageIntoEditable(element, image, options = {}) {
    if (!image?.dataUrl) return { inserted: false };
    if (!element) throw new Error('未找到可插入尾图的正文编辑器');
    const file = options.file || await validatedTailImageFile(image);
    const ensureCurrent = () => {
      options.ensureCurrent?.();
      if (!element.isConnected) throw new Error('尾图处理时编辑器发生变化，请检查当前稿件');
    };
    ensureCurrent();
    const originalText = normalizedText(element.textContent);
    const imagesBeforePaste = new Set(element.querySelectorAll('img'));
    const originalSources = new Set([...imagesBeforePaste].map(node => node.getAttribute('src') || node.getAttribute('data-src') || ''));
    const originalImageSources = [...imagesBeforePaste].map(node => ({ node, source: node.getAttribute('src') || node.getAttribute('data-src') || '' }));
    const originalPresent = () => (!originalText || normalizedText(element.textContent).includes(originalText))
      && (() => {
        const remaining = [...element.querySelectorAll('img')];
        return originalImageSources.every(original => {
          const index = remaining.findIndex(node => node === original.node || (original.source
            && (node.getAttribute('src') || node.getAttribute('data-src') || '') === original.source));
          if (index < 0) return false;
          remaining.splice(index, 1);
          return true;
        });
      })();
    const fingerprint = imageFingerprint(image);
    const existing = matchingImage(element, image, fingerprint);
    const readyImage = node => {
      if (!node?.complete || node.naturalWidth <= 0 || !nativeActionVisible(node)) return false;
      const source = node.getAttribute('src') || node.getAttribute('data-src') || '';
      if (/^(blob:|data:image\/(png|jpe?g|gif|webp);base64,)/i.test(source)) return true;
      try { const url = new URL(source, location.href); return url.protocol === 'https:' && url.hostname === 'mmbiz.qpic.cn'; }
      catch { return false; }
    };
    const deadline = Date.now() + 3000;
    const observe = async find => {
      let stableNode = null;
      let stableSource = '';
      let stableSince = 0;
      while (true) {
        ensureCurrent();
        const node = find();
        if (readyImage(node) && originalPresent()
          && element.querySelectorAll('img').length >= imagesBeforePaste.size + (existing ? 0 : 1)) {
          const source = node.getAttribute('src') || node.getAttribute('data-src') || '';
          if (stableNode === node && stableSource === source && Date.now() - stableSince >= 100) return node;
          if (stableNode !== node || stableSource !== source) {
            stableNode = node; stableSource = source; stableSince = Date.now();
          }
        } else { stableNode = null; stableSince = 0; }
        if (Date.now() >= deadline) throw new Error(originalPresent()
          ? '尾图插入未能确认，请检查当前稿件和图片转存状态后手动处理'
          : '尾图处理后未能确认原文完整，请检查当前稿件后手动处理');
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    };
    if (existing) {
      const observed = await observe(() => matchingImage(element, image, fingerprint));
      observed.dataset.moliImage = fingerprint;
      const movedToEnd = moveTailImageToEnd(element, image, fingerprint);
      await observe(() => matchingImage(element, image, fingerprint));
      return { inserted: false, duplicate: true, movedToEnd };
    }
    element.focus();
    selectContents(element, 'bottom');
    let handledByWechat = false;
    try {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true, cancelable: true, composed: true, clipboardData: transfer
      });
      handledByWechat = !element.dispatchEvent(pasteEvent);
    } catch { /* Fall through to a data URL image for older Chrome builds. */ }
    if (!handledByWechat) {
      selectContents(element, 'bottom');
      const safeDataUrl = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=]+$/i.test(image.dataUrl)
        ? image.dataUrl : '';
      if (!safeDataUrl) throw new Error('尾图格式不受支持');
      const html = `<p style="margin:26px 0 0;text-align:center;"><img src="${safeDataUrl}" data-moli-image="${fingerprint}" alt="" style="display:block;max-width:100%;height:auto;margin:0 auto;" /></p>`;
      if (!element.ownerDocument.execCommand('insertHTML', false, html)) element.insertAdjacentHTML('beforeend', html);
      element.dispatchEvent(new InputEvent('input', {
        bubbles: true, composed: true, inputType: 'insertFromPaste', data: null
      }));
    }
    const insertedImage = await observe(() => {
      const candidates = [...element.querySelectorAll('img')].filter(node => !imagesBeforePaste.has(node)
        && !originalSources.has(node.getAttribute('src') || node.getAttribute('data-src') || ''));
      return candidates.length === 1 ? candidates[0] : null;
    });
    insertedImage.dataset.moliImage = fingerprint;
    moveTailImageToEnd(element, image, fingerprint);
    await observe(() => matchingImage(element, image, fingerprint));
    const fingerprints = new Set(String(element.dataset.moliImages || '').split(',').filter(Boolean));
    fingerprints.add(fingerprint);
    element.dataset.moliImages = [...fingerprints].join(',');
    return { inserted: true, handledByWechat };
  }

  function nativeRepostMetadata() {
    return {
      publisher: document.querySelector('.js_reprint_biz_nickname')?.textContent?.trim() || '',
      author: document.querySelector('.js_reprint_author')?.textContent?.trim() || ''
    };
  }

  function nativeRepostState() {
    const search = new URL(location.href).searchParams;
    const dialog = findFirst(SELECTORS.nativeRepostDialog);
    const source = findFirst(SELECTORS.nativeRepostSource);
    const tip = findFirst(SELECTORS.nativeRepostTip);
    const mode = search.get('share') === '1' || isVisible(dialog);
    const modalVisible = isVisible(dialog);
    const sourceVisible = isVisible(source);
    // This platform node is reserved for the read-only repost warning. Its
    // wording has changed before, so keying permission on one sentence can
    // accidentally turn a read-only article into a modifiable one.
    const readOnlyTipVisible = isVisible(tip);
    const ready = mode && !modalVisible && (sourceVisible || readOnlyTipVisible);
    return {
      mode,
      modalVisible,
      ready,
      readOnly: readOnlyTipVisible,
      canModify: ready && Boolean(findBodyEditor()) && !readOnlyTipVisible
    };
  }

  function validateWechatUrl(rawUrl) {
    let url;
    try { url = new URL(rawUrl); }
    catch { throw new Error('请输入有效的公众号文章链接'); }
    if (url.protocol !== 'https:' || url.hostname !== 'mp.weixin.qq.com') {
      throw new Error('目前仅支持 https://mp.weixin.qq.com 的文章链接');
    }
    return url.toString();
  }

  function waitForVisible(selectorList, timeout = 3000) {
    const startedAt = Date.now();
    return new Promise(resolve => {
      const check = () => {
        const element = findFirst(selectorList);
        if (element && isVisible(element)) return resolve(element);
        if (Date.now() - startedAt >= timeout) return resolve(null);
        setTimeout(check, 80);
      };
      check();
    });
  }

  function visibleActionByText(labels) {
    const expected = new Set(labels.map(normalizedText));
    const candidates = document.querySelectorAll('body *');
    const matches = [...candidates].filter(element => {
      if (!isVisible(element) || host.contains(element)) return false;
      const values = [element.textContent, element.getAttribute('aria-label'), element.getAttribute('title')]
        .map(normalizedText).filter(Boolean);
      return values.some(value => expected.has(value));
    });
    // Prefer the smallest matching leaf. WeChat often binds the click listener on
    // a parent div while the visible label lives in a span; clicking the span lets
    // the native event bubble to that parent without depending on private classes.
    return matches.sort((left, right) => {
      const leftChildren = left.querySelectorAll('*').length;
      const rightChildren = right.querySelectorAll('*').length;
      return leftChildren - rightChildren;
    })[0] || null;
  }

  function nativeRepostEntry() {
    const known = findFirst(SELECTORS.nativeRepostEntry);
    if (known && isVisible(known) && !host.contains(known)) return known;
    return visibleActionByText(['转载', '转载文章']);
  }

  function newContentEntry() {
    const known = findFirst(SELECTORS.newContentEntry);
    if (known && isVisible(known) && !host.contains(known)) return known;
    return visibleActionByText(['新建内容', '新建图文', '更多']);
  }

  function enhanceHomeRepostEntry() {
    if (!isHomePage) return;
    const entry = nativeRepostEntry();
    if (!entry || entry.dataset.moliRepostReady === 'true') return;
    const action = entry.closest('button, a, [role="button"], [onclick]') || entry.parentElement || entry;
    entry.dataset.moliRepostReady = 'true';
    entry.classList.add('moli-native-repost-entry');
    entry.title = '选中文章后，墨流会自动打开转载配置';
    action.addEventListener('click', () => {
      rememberRepostIntent().catch(() => {});
    }, { capture: true });
  }

  async function revealNativeRepostEntry() {
    let entry = nativeRepostEntry();
    if (entry) return entry;
    const menuTrigger = newContentEntry();
    if (!menuTrigger) return null;
    clickWechatAction(menuTrigger);
    const startedAt = Date.now();
    while (Date.now() - startedAt < 3000) {
      entry = nativeRepostEntry();
      if (entry) return entry;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    return null;
  }

  async function openNativeRepostDialog() {
    const visibleDialog = findFirst(SELECTORS.nativeRepostDialog);
    if (isVisible(visibleDialog)) return visibleDialog;
    const entry = await revealNativeRepostEntry();
    if (!entry) throw new Error('未找到公众号页面中的“转载”按钮，请确认当前是图文编辑页');
    drawer.classList.remove('is-open');
    clickWechatAction(entry);
    const dialog = await waitForVisible(SELECTORS.nativeRepostDialog);
    if (!dialog) throw new Error('已点击“转载”，但公众号转载窗口未打开，请检查页面提示');
    return dialog;
  }

  async function searchNativeRepost(payload) {
    const url = validateWechatUrl(payload.url);
    await openNativeRepostDialog();
    const input = await waitForVisible(SELECTORS.nativeRepostSearch);
    if (!input) throw new Error('转载窗口已打开，但未找到原文搜索框');
    setNativeValue(input, url);
    await rememberPendingPublicFallback({ ...payload, url });
    const searchButton = findFirst(SELECTORS.nativeRepostSearchButton);
    if (searchButton) clickWechatAction(searchButton);
    else {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
    }
    setTimeout(maybeHandlePendingPublicFallback, 0);
    return { message: '已自动打开转载窗口并搜索原文，请选择文章并点击“确定”' };
  }

  function nativeSearchRejectedAsNonOriginal() {
    const dialog = findFirst(SELECTORS.nativeRepostDialog);
    if (!isVisible(dialog)) return false;
    const text = normalizedText(dialog.textContent);
    return /不是有效的账号原创文章链接|不是有效的原创文章链接|该文章未声明原创|无法转载非原创文章/.test(text);
  }

  async function maybeHandlePendingPublicFallback() {
    if (pendingPublicFallbackRunning) return;
    const record = await pendingPublicFallback();
    if (!record || pendingPublicFallbackRunning) return;

    if (!record.invalidOriginal) {
      if (nativeSearchRejectedAsNonOriginal()) {
        record.invalidOriginal = true;
        await storePendingPublicFallback(record);
        await clearPendingNativeApply();
        showHostNotice(record.payload.permissionConfirmed
          ? '检测到该文章未声明原创；关闭转载窗口后将自动按公开正文导入'
          : '检测到该文章未声明原创；如已获单独授权，请勾选授权后使用公开正文直导');
      } else if (nativeRepostState().ready) {
        await clearPendingPublicFallback();
      }
      return;
    }

    if (isVisible(findFirst(SELECTORS.nativeRepostDialog)) || !findBodyEditor()) return;
    if (!record.payload.permissionConfirmed) {
      await clearPendingPublicFallback();
      openPanel('repost');
      showHostNotice('该文章无法原生转载；请确认单独授权并勾选后，再点击“尝试直接读取公开正文”', true);
      return;
    }

    pendingPublicFallbackRunning = true;
    try {
      const result = await queueImportRepost(record.payload);
      if (record.tailImageOmitted) {
        result.warnings.push('页面跳转时结尾图片因体积过大未能暂存，请重新选择后应用。');
      }
      await clearPendingPublicFallback();
      const warning = result.warnings.length ? `；${result.warnings.join(' ')}` : '';
      showHostNotice(`原生转载不可用，已自动改用公开正文直导；${result.message}${warning}`);
    } catch (error) {
      await clearPendingPublicFallback();
      openPanel('repost');
      showHostNotice(error.message || '公开正文自动导入失败，请点击按钮重试', true);
    } finally {
      pendingPublicFallbackRunning = false;
    }
  }

  // Watch only the fields this read may replace. No observer of incidental
  // editor mutations: exact snapshots conservatively reject those at write time.
  function captureImportRead(intent = ++editorWriteIntent) {
    const editor = findBodyEditor();
    if (!editor) throw new Error('未找到正文编辑器，请确认当前是图文编辑页');
    const selectors = [SELECTORS.titleEditor, SELECTORS.hiddenTitle, SELECTORS.author,
      SELECTORS.digest, SELECTORS.sourceUrl];
    const fields = selectors.map(names => findFirst(names));
    const value = node => node ? ('value' in node ? node.value : node.textContent) : null;
    const values = fields.map(value);
    const html = editor.innerHTML, text = editor.textContent, identity = importContentIdentity(editor);
    let changed = false, reading = true;
    const onInput = event => {
      if ([editor, ...fields].some(node => node && (node === event.target || node.contains?.(event.target)))) changed = true;
    };
    const documents = [...new Set([document, editor.ownerDocument])];
    for (const doc of documents) {
      doc.addEventListener('input', onInput, true);
      doc.addEventListener('change', onInput, true);
    }
    return {
      editor,
      ownsEditor() { return intent === editorWriteIntent && editor.isConnected && findBodyEditor() === editor; },
      check() {
        if (intent !== editorWriteIntent || !editor.isConnected || findBodyEditor() !== editor
          || selectors.some((names, index) => findFirst(names) !== fields[index])
          || (reading && (changed || editor.innerHTML !== html || editor.textContent !== text
            || importContentIdentity(editor) !== identity || fields.some((node, index) => value(node) !== values[index])))) {
          throw new Error('读取期间文章或写入操作已改变，本次原文未继续覆盖；请检查当前稿件后重新读取');
        }
      },
      release() {
        if (!reading) return;
        reading = false;
        for (const doc of documents) {
          doc.removeEventListener('input', onInput, true);
          doc.removeEventListener('change', onInput, true);
        }
      }
    };
  }

  async function importRepost(payload, readGuard) {
    if (!payload.permissionConfirmed) throw new Error('请先确认已获得转载及修改权限');
    const read = readGuard || captureImportRead();
    try {
      read.check();
      const tailFile = await validatedTailImageFile(payload.tailImage);
      read.check();
      const fetched = await chrome.runtime.sendMessage({ type: 'MOLI_FETCH_ARTICLE', url: payload.url });
      read.check();
      if (!fetched?.ok) throw new Error(fetched?.error || '读取原文失败');
      const article = parseWechatArticle(fetched.html, fetched.finalUrl || payload.url);
      const attribution = attributionBlock(article.publisher, article.author);
      const note = editorNote(payload.bodyNote || payload.note, payload.bodyNoteTitle || '编者按');
      let content = attribution + article.content;
      if (note) content = payload.position === 'bottom' ? content + note : attribution + note + article.content;
      const warnings = imageWarnings(content);
      const desiredTitle = transformedTitle(article.title, payload);
      const bodyEditor = read.editor;
      const desiredFingerprint = contentFingerprint(content);
      const existingTailBlock = tailImageBlock(matchingImage(bodyEditor, payload.tailImage));
      const desiredText = plainTextFromHtml(content);
      const verifyContent = importContentVerifier(content, payload.tailImage);
      const sameContent = editableMatchesText(bodyEditor, desiredText) && verifyContent(bodyEditor);
      read.check();
      // The read is now complete. Later checks protect against a newer write
      // intent or a replaced editor, rather than comparing our own new content.
      read.release();
      if (sameContent) {
        warnings.push('图文正文已是目标内容，已跳过重复写入。');
      } else {
        if (existingTailBlock) existingTailBlock.remove();
        try {
          await replaceEditableVerified(bodyEditor, content, desiredText,
            '原文图文结构或链接未能完整写入，请检查当前稿件后手动处理', verifyContent, () => read.check());
          read.check();
          bodyEditor.dataset.moliImport = desiredFingerprint;
        } finally {
          // Retain the confirmed tail only while this operation still owns the
          // editor. A newer write owns its own complete body and tail choice.
          if (existingTailBlock && read.ownsEditor() && !matchingImage(bodyEditor, payload.tailImage)) bodyEditor.append(existingTailBlock);
        }
      }
      if (!sameContent && !existingTailBlock && payload.tailImage) {
        const fingerprints = new Set(String(bodyEditor.dataset.moliImages || '').split(',').filter(Boolean));
        fingerprints.delete(imageFingerprint(payload.tailImage));
        bodyEditor.dataset.moliImages = [...fingerprints].join(',');
      }
      read.check();
      const imageResult = await pasteImageIntoEditable(bodyEditor, payload.tailImage, { file: tailFile, ensureCurrent: () => read.check() });
      read.check();
      if (imageResult.duplicate && imageResult.movedToEnd) warnings.push('全文中已存在相同尾图，已保留并移动到文章结尾。');
      else if (imageResult.duplicate) warnings.push('全文中已存在相同尾图，已跳过重复添加。');
      if (imageResult.inserted) warnings.push('尾图已显示，保存前请确认公众号完成图片转存。');
      // Do not label stale/partial body content with the new article's metadata.
      if (!editableMatchesText(bodyEditor, desiredText) || !verifyContent(bodyEditor)) {
        throw new Error('原文图文结构或链接未能确认，未更新标题和来源；请检查当前稿件后手动处理');
      }
      if (normalizedText(currentTitle()) === normalizedText(desiredTitle)) {
        warnings.push('标题已是目标内容，已跳过重复写入。');
      } else {
        await setTitle(desiredTitle);
      }
      read.check();
      await setArticleMetadata({ ...article, title: '' });
      if (!article.isOriginal) warnings.push('未检测到原创标识，已按普通新文章导入。');
      return {
        message: `已导入《${article.title}》`,
        warnings
      };
    } finally { read.release(); }
  }

  function nativeRepostNotReady(message) {
    const error = new Error(message);
    error.code = 'MOLI_REPOST_NOT_READY';
    return error;
  }

  function nativeEditableReady(element, contentEditable) {
    return Boolean(element && nativeActionVisible(element, false) && nativeActionEnabled(element)
      && !element.readOnly && (!contentEditable || element.isContentEditable
        || element.ownerDocument.designMode?.toLowerCase() === 'on'));
  }

  function readyNativeField(selectors, contentEditable) {
    for (const selector of selectors) {
      const field = [...document.querySelectorAll(selector)].find(node => nativeEditableReady(node, contentEditable));
      if (field) return field;
    }
    return null;
  }

  function readyNativeBody() {
    const direct = readyNativeField(SELECTORS.bodyEditor, true);
    if (direct) return direct;
    for (const frame of document.querySelectorAll('#edui1_iframeholder iframe, iframe[id^="ueditor_"]')) {
      if (!nativeActionVisible(frame, false)) continue;
      try {
        const doc = frame.contentDocument;
        const candidates = [...(doc?.querySelectorAll('[contenteditable="true"]') || [])];
        if (doc?.designMode?.toLowerCase() === 'on') candidates.push(doc.body);
        const field = candidates.find(node => nativeEditableReady(node, true));
        if (field) return field;
      } catch { /* Cross-origin editors cannot be inspected or safely changed. */ }
    }
    return null;
  }

  function nativeRepostTargets() {
    const repost = nativeRepostState();
    if (!repost.ready) throw nativeRepostNotReady('转载原文仍在载入');
    const titleField = readyNativeField(SELECTORS.nativeRepostTitle, false);
    const contentField = readyNativeField(SELECTORS.nativeRepostContent, true);
    if (!titleField || !contentField) throw nativeRepostNotReady('编者荐语编辑器尚未就绪');
    let bodyEditor = null;
    let articleTitleField = null;
    if (!repost.readOnly) {
      bodyEditor = readyNativeBody();
      if (!bodyEditor) throw nativeRepostNotReady('正文编辑器尚未就绪');
      articleTitleField = readyNativeField(SELECTORS.titleEditor, true) || readyNativeField(SELECTORS.hiddenTitle, false);
      if (!articleTitleField) throw nativeRepostNotReady('文章标题栏尚未就绪');
    }
    return { repost: { ...repost, canModify: !repost.readOnly }, titleField, contentField, bodyEditor, articleTitleField };
  }

  async function applyNativeRepostReady(payload, options = {}) {
    const targets = nativeRepostTargets();
    const { repost, titleField, contentField, bodyEditor, articleTitleField } = targets;
    const oldTitle = articleTitleField?.isContentEditable ? articleTitleField.textContent : articleTitleField?.value;
    const desiredTitle = repost.canModify ? transformedTitle(oldTitle, payload) : '';
    let bodyWriteStarted = false;
    const ensureCurrent = () => {
      if (options.isCurrent && !options.isCurrent()) {
        const error = new Error('该增补请求已被新操作替代');
        error.code = 'MOLI_REPOST_CANCELLED';
        throw error;
      }
      try {
        const current = nativeRepostTargets();
        if (current.titleField !== titleField || current.contentField !== contentField
          || current.bodyEditor !== bodyEditor || current.articleTitleField !== articleTitleField
          || current.repost.canModify !== repost.canModify) throw nativeRepostNotReady('原生编辑器正在重新载入');
      } catch (error) {
        if (bodyWriteStarted && error.code === 'MOLI_REPOST_NOT_READY') {
          throw new Error('正文写入时编辑器发生变化，请检查当前稿件后手动重新应用');
        }
        throw error;
      }
    };
    ensureCurrent();
    const tailFile = payload.insertBody && repost.canModify ? await validatedTailImageFile(payload.tailImage) : null;
    ensureCurrent();
    await clearPendingPublicFallback();
    ensureCurrent();
    const recommendationTitle = MoliMarkdown.truncateText(payload.noteTitle || '编者荐语', 10);
    const recommendationContent = MoliMarkdown.truncateText(payload.note || '', 120);
    await setNativeValueVerified(titleField, recommendationTitle, '荐语标题未能写入公众号编辑器');
    ensureCurrent();
    await replaceEditableVerified(
      contentField,
      MoliMarkdown.escapeHtml(recommendationContent),
      recommendationContent,
      '荐语正文未能写入公众号编辑器'
    );
    ensureCurrent();
    const warnings = [];
    if (repost.canModify) {
      if (desiredTitle !== oldTitle) {
        if (articleTitleField.isContentEditable) {
          await replaceEditableVerified(articleTitleField, MoliMarkdown.escapeHtml(desiredTitle), desiredTitle, '标题未能写入公众号编辑器');
        } else {
          await setNativeValueVerified(articleTitleField, desiredTitle, '标题未能写入公众号编辑器');
        }
      }
      else warnings.push('标题增补已存在，已跳过重复添加。');
      ensureCurrent();
    }
    if (payload.insertBody) {
      if (repost.canModify) {
        bodyWriteStarted = true;
        const metadata = nativeRepostMetadata();
        const attribution = attributionBlock(metadata.publisher, metadata.author);
        const note = editorNote(payload.bodyNote, payload.bodyNoteTitle || '编者按');
        const attributionText = plainTextFromHtml(attribution);
        const noteText = plainTextFromHtml(note);
        const hasPlatformAttribution = attribution
          && platformAttributionPresent(bodyEditor, metadata, attributionText);
        const removedDuplicateAttribution = hasPlatformAttribution
          && removeDuplicateMoliAttribution(bodyEditor, attributionText);
        const hasAttribution = hasPlatformAttribution
          || (attribution && editorContainsText(bodyEditor, attributionText));
        const hasNote = note && editorContainsText(bodyEditor, payload.bodyNote || noteText);
        if (note && !hasNote && payload.position === 'top') {
          await appendEditableVerified(bodyEditor, note, noteText, { position: 'top', ensureCurrent });
        }
        if (attribution && !hasAttribution) {
          await appendEditableVerified(bodyEditor, attribution, attributionText, { position: 'top', ensureCurrent });
        }
        if (note && !hasNote && payload.position === 'bottom') {
          await appendEditableVerified(bodyEditor, note, noteText, { position: 'bottom', ensureCurrent });
        }
        if (removedDuplicateAttribution) warnings.push('已移除与微信原生介绍重复的墨流来源署名。');
        else if (hasPlatformAttribution) warnings.push('微信已提供原生来源介绍，已跳过重复添加。');
        else if (hasAttribution) warnings.push('全文中已存在相同来源署名，已跳过重复添加。');
        if (hasNote) warnings.push('全文中已存在相同正文增补，已跳过重复添加。');
        const imageResult = await pasteImageIntoEditable(bodyEditor, payload.tailImage, { file: tailFile, ensureCurrent });
        if (imageResult.duplicate) warnings.push('全文中已存在相同尾图，已跳过重复添加。');
        if (imageResult.inserted) warnings.push('尾图已显示，保存前请确认公众号完成图片转存。');
        if (!metadata.publisher || !metadata.author) warnings.push('来源账号或作者未完整识别，请检查文首署名。');
      } else {
        warnings.push('该原文未授予正文修改权限，未改标题和正文；如有单独授权，可使用下方公开正文直导。');
      }
    }
    ensureCurrent();
    return {
      message: options.automatic
        ? (repost.canModify && payload.insertBody ? '原生转载已自动增补完成' : '原生转载荐语已自动填写')
        : (repost.canModify && payload.insertBody ? '已填写荐语并增补正文' : '已填写公众号原生转载荐语'),
      warnings
    };
  }

  async function applyNativeRepost(payload) {
    const generation = await clearPendingNativeApply();
    if (generation !== pendingNativeApplyGeneration) return { message: '该增补请求已被新操作替代' };
    const repost = nativeRepostState();
    if (!repost.ready) {
      const pendingGeneration = await rememberPendingNativeApply(payload);
      try {
        const searchResult = await searchNativeRepost(payload);
        if (pendingGeneration !== pendingNativeApplyGeneration) return { message: '该增补请求已被新操作替代' };
        return {
          ...searchResult,
          pendingSelection: true,
          warnings: ['选中原文并点击公众号的“转载”后，墨流会自动完成增补。']
        };
      } catch (error) {
        if (pendingGeneration === pendingNativeApplyGeneration) await clearPendingNativeApply();
        throw error;
      }
    }
    try {
      return await applyNativeRepostReady(payload, { isCurrent: () => generation === pendingNativeApplyGeneration });
    } catch (error) {
      if (error.code === 'MOLI_REPOST_CANCELLED') return { message: '该增补请求已被新操作替代' };
      if (error.code !== 'MOLI_REPOST_NOT_READY') throw error;
      if (generation !== pendingNativeApplyGeneration) return { message: '该增补请求已被新操作替代' };
      await rememberPendingNativeApply(payload);
      return { pendingEditor: true, message: '原文已选中，编辑器就绪后会自动完成增补' };
    }
  }

  async function maybeApplyPendingNativeRepost() {
    if (pendingNativeApplyRunning) return;
    clearTimeout(pendingNativeApplyRetryTimer);
    pendingNativeApplyRunning = true;
    const generation = pendingNativeApplyGeneration;
    let record;
    try {
      record = await pendingNativeApply();
      if (!record || generation !== pendingNativeApplyGeneration) return;
      armPendingNativeExpiry(record);
      const result = await applyNativeRepostReady(record.payload, {
        automatic: true,
        isCurrent: () => generation === pendingNativeApplyGeneration && !pendingNativeApplyCleared
      });
      if (generation !== pendingNativeApplyGeneration) return;
      if (record.tailImageOmitted) {
        result.warnings.push('页面跳转时结尾图片因体积过大未能暂存，请重新选择后应用。');
      }
      await clearPendingNativeApply();
      const warning = result.warnings.length ? `；${result.warnings.join(' ')}` : '';
      showHostNotice(`${result.message}${warning}`);
    } catch (error) {
      if (generation !== pendingNativeApplyGeneration || error.code === 'MOLI_REPOST_CANCELLED') return;
      if (error.code === 'MOLI_REPOST_NOT_READY') {
        const key = `${record?.startedAt}:${generation}:${error.message}`;
        if (key !== pendingNativeApplyWaitKey) {
          pendingNativeApplyWaitKey = key;
          showHostNotice(`${error.message}，就绪后会自动继续增补`);
        }
        // Legacy iframe contents and DOM properties may change without a
        // mutation in the parent document. Recheck readiness, never a failed
        // body write, within the original fixed expiry window.
        pendingNativeApplyRetryTimer = setTimeout(maybeApplyPendingNativeRepost, 1000);
        return;
      }
      if (record) await clearPendingNativeApply();
      showHostNotice(error.message || '原生转载自动增补失败，请再次点击应用', true);
    } finally {
      pendingNativeApplyRunning = false;
      if (generation !== pendingNativeApplyGeneration && activePendingNativeApply(pendingNativeApplyMemory)) schedulePendingActions();
    }
  }

  function imageWarnings(html) {
    const count = (html.match(/<img\b/gi) || []).length;
    return count ? [`检测到 ${count} 张图片。首次保存前请确认公众号已完成图片转存。`] : [];
  }

  function editorStatus() {
    const repost = nativeRepostState();
    const metadata = nativeRepostMetadata();
    let nativeTargets = null;
    if (repost.ready) {
      try { nativeTargets = nativeRepostTargets(); }
      catch { /* Readiness is reported separately from copyright permission. */ }
    }
    return {
      titleEditor: Boolean(findFirst(SELECTORS.titleEditor) || findFirst(SELECTORS.hiddenTitle)),
      bodyEditor: Boolean(findBodyEditor()),
      nativeRepostMode: repost.mode,
      nativeRepostModal: repost.modalVisible,
      nativeRepostReady: repost.ready,
      nativeRepostCanModify: nativeTargets?.repost.canModify ?? repost.canModify,
      nativeRepostEditorReady: Boolean(nativeTargets),
      nativeRepostReadOnly: repost.readOnly,
      nativePublisher: metadata.publisher,
      nativeAuthor: metadata.author,
      saveButton: Boolean(nativeControlState(SELECTORS.save).button),
      publishButton: Boolean(nativeControlState(SELECTORS.publish).button),
      url: location.pathname
    };
  }

  const NATIVE_DIALOG_SELECTOR = 'dialog, [role="dialog"], [aria-modal="true"], .weui-desktop-dialog, .weui-desktop-dialog__wrp, .dialog_wrp';
  const NATIVE_FEEDBACK_SELECTOR = `${NATIVE_DIALOG_SELECTOR}, [role="alert"], [role="status"], .weui-desktop-toast, .weui-desktop-msg, .tips_global, .page_msg`;
  let nativeActionBusy = false;

  function nativeActionVisible(element, requireArea = true) {
    if (!isVisible(element)) return false;
    const rect = element.getBoundingClientRect();
    if (requireArea && (rect.width <= 0 || rect.height <= 0)) return false;
    for (let node = element; node; node = node.parentElement) {
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      if (Number(style.opacity) === 0 || style.display === 'none' || style.visibility === 'collapse') return false;
    }
    return true;
  }

  function nativeActionEnabled(element) {
    if (element.matches(':disabled') || element.hasAttribute('disabled')) return false;
    for (let node = element; node; node = node.parentElement) {
      if (node.inert || node.getAttribute('aria-disabled')?.toLowerCase() === 'true'
        || node.matches('.disabled, .is-disabled, .weui-desktop-btn_disabled')
        || node.ownerDocument.defaultView.getComputedStyle(node).pointerEvents === 'none') return false;
    }
    return true;
  }

  function nativeControlState(selectorList) {
    const seen = new Set();
    const state = { button: null, found: false, visible: false };
    const interactive = 'button, input[type="button"], input[type="submit"], a, [role="button"]';
    for (const selector of selectorList) {
      for (const match of document.querySelectorAll(selector)) {
        const children = match.matches(interactive) ? [] : [...match.querySelectorAll(interactive)];
        for (const candidate of children.length ? children : [match]) {
          if (seen.has(candidate) || host.contains(candidate)) continue;
          seen.add(candidate);
          state.found = true;
          if (!nativeActionVisible(candidate)) continue;
          state.visible = true;
          if (!nativeActionEnabled(candidate)) continue;
          state.button = candidate;
          return state;
        }
      }
    }
    return state;
  }

  function nativeFeedback(button) {
    const editor = findBodyEditor();
    const nodes = new Set(document.querySelectorAll(NATIVE_FEEDBACK_SELECTOR));
    if (button) nodes.add(button);
    return new Map([...nodes].filter(node => !host.contains(node) && !editor?.contains(node)
      && !node.closest('[contenteditable="true"], #js_content')).map(node => [node, {
      text: String(node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 3000),
      visible: nativeActionVisible(node),
      dialog: node.matches(NATIVE_DIALOG_SELECTOR)
    }]));
  }

  function nativeFeedbackError(text) {
    return /(?:保存|发布|发表|群发|操作).{0,12}(?:失败|错误|异常)|权限不足|(?:无|没有).{0,6}权限|不能为空|请填写|网络(?:错误|异常)/.test(text);
  }

  function ensureNativeActionTarget(button, label) {
    button.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const rect = button.getBoundingClientRect();
    const view = button.ownerDocument.defaultView;
    const points = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]];
    const exposed = points.some(([xFraction, yFraction]) => {
      const x = rect.left + rect.width * xFraction;
      const y = rect.top + rect.height * yFraction;
      if (x < 0 || y < 0 || x >= view.innerWidth || y >= view.innerHeight) return false;
      const top = button.ownerDocument.elementFromPoint(x, y);
      // The user's command came through this extension's own drawer. Native
      // modals and unrelated overlays must still block underlying controls.
      return Boolean(top && (button.contains(top) || host.contains(top)));
    });
    if (!exposed) throw new Error(`“${label}”按钮被遮挡或不在可操作区域，请先处理公众号页面提示`);
  }

  async function clickNative(kind, selectorList, label) {
    if (nativeActionBusy) throw new Error('上一项公众号操作仍在处理中，请先查看页面结果');
    const control = nativeControlState(selectorList);
    const before = nativeFeedback(control.button);
    if (kind === 'publish' && [...before.values()].some(item => item.visible && item.dialog
      && /发表|发布|群发/.test(item.text) && !nativeFeedbackError(item.text))) {
      return { confirmed: true, alreadyOpen: true, message: '发表窗口已经打开，请在公众号页面核对后自行确认' };
    }
    if (!control.found) throw new Error(`未找到“${label}”按钮`);
    if (!control.visible) throw new Error(`“${label}”按钮当前不可见，请先打开正确的公众号编辑页面`);
    if (!control.button) throw new Error(`“${label}”按钮当前不可用，请先处理公众号页面提示`);
    const button = control.button;
    if (kind === 'publish') {
      const text = String(button.innerText || button.value || button.getAttribute('aria-label') || button.textContent || '').replace(/\s+/g, '');
      if (button.closest(NATIVE_DIALOG_SELECTOR) || !['发表', '发布'].includes(text)) {
        throw new Error('无法确认此控件是发表入口，最终发表确认请在公众号页面自行操作');
      }
    }
    ensureNativeActionTarget(button, label);
    nativeActionBusy = true;
    try {
      return await new Promise((resolve, reject) => {
        let finished = false;
        let timer;
        const finish = (result, error) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          observer.disconnect();
          error ? reject(error) : resolve(result);
        };
        const check = () => {
          const changed = [...nativeFeedback(button)].map(([node, item]) => ({ item, old: before.get(node) }))
            .filter(({ item, old }) => item.visible && (!old?.visible || old.text !== item.text));
          const failure = changed.find(({ item }) => nativeFeedbackError(item.text));
          if (failure) return finish(null, new Error(`公众号提示：${failure.item.text}`));
          const confirmed = changed.some(({ item }) => kind === 'save'
            ? /^(?:(?:草稿)?保存(?:草稿)?成功|保存完成|已(?:自动)?保存)/.test(item.text)
            : item.dialog && /发表|发布|群发/.test(item.text));
          if (confirmed) finish({ confirmed: true, message: kind === 'save'
            ? '公众号已提示保存成功' : '已打开发表窗口，请在公众号页面核对后自行确认' });
        };
        const observer = new MutationObserver(check);
        observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
        timer = setTimeout(() => finish({ confirmed: false, message: kind === 'save'
          ? '已点击“保存为草稿”，尚未看到保存结果，请检查公众号页面'
          : '已点击“发表”，尚未确认发表窗口是否打开，请检查公众号页面' }), 3500);
        try { clickWechatAction(button); check(); }
        catch (error) { finish(null, error); }
      });
    } finally {
      nativeActionBusy = false;
    }
  }

  async function handleAction(action, payload) {
    // Searching native repost records a possible automatic public import; it
    // is a write intent. STATUS and article inspection remain read-only.
    const intent = ['APPLY_MARKDOWN', 'SEARCH_NATIVE_REPOST', 'IMPORT_REPOST',
      'APPLY_NATIVE_REPOST', 'ENHANCE_NATIVE_REPOST'].includes(action) ? ++editorWriteIntent : editorWriteIntent;
    switch (action) {
      case 'STATUS': return editorStatus();
      case 'GET_REPOST_ARTICLE': {
        if (!nativeRepostState().ready) throw new Error('请先选择转载原文、填写原文链接，或粘贴文章内容');
        const editor = findBodyEditor() || findFirst(['#ueditor_0 .rich_media_content .ProseMirror', '#ueditor_0 .rich_media_content', '#js_content']);
        const text = editor?.innerText || editor?.textContent || '';
        if (!text.trim()) throw new Error('未读到原文文字，可填写链接或粘贴文章内容后生成');
        if (text.length > 60000) throw new Error('原文超过 6 万字符，请粘贴需要推荐的部分');
        return { title: currentTitle(), text: text.trim() };
      }

      case 'APPLY_MARKDOWN':
        await clearPendingNativeApply();
        await clearPendingPublicFallback();
        return applyMarkdown(payload, intent);
      case 'SEARCH_NATIVE_REPOST':
        await clearPendingNativeApply();
        return searchNativeRepost(payload);
      case 'IMPORT_REPOST': {
        const read = payload.permissionConfirmed ? captureImportRead(intent) : null;
        try {
          await clearPendingNativeApply();
          await clearPendingPublicFallback();
          return await queueImportRepost(payload, read);
        } finally { read?.release(); }
      }
      case 'APPLY_NATIVE_REPOST': return applyNativeRepost(payload);
      case 'ENHANCE_NATIVE_REPOST': return applyNativeRepost(payload);
      case 'SAVE_DRAFT': return clickNative('save', SELECTORS.save, '保存为草稿');
      case 'OPEN_PUBLISH': return clickNative('publish', SELECTORS.publish, '发表');
      case 'CLOSE_PANEL': drawer.classList.remove('is-open'); return { message: 'closed' };
      default: throw new Error(`未知操作：${action}`);
    }
  }

  let editorWriteIntent = 0;
  let importQueue = Promise.resolve();
  function queueImportRepost(payload, readGuard) {
    const read = readGuard || (payload.permissionConfirmed ? captureImportRead() : null);
    const current = importQueue.then(() => importRepost(payload, read));
    importQueue = current.catch(() => {});
    return current.finally(() => read?.release());
  }

  window.addEventListener('message', async event => {
    if (event.source !== panel.contentWindow || event.data?.source !== 'moli-panel') return;
    const { requestId, action, payload = {} } = event.data;
    try {
      const result = await handleAction(action, payload);
      panel.contentWindow.postMessage({ source: 'moli-host', requestId, ok: true, result }, '*');
    } catch (error) {
      panel.contentWindow.postMessage({ source: 'moli-host', requestId, ok: false, error: error.message || '操作失败' }, '*');
    }
  });

  if (isHomePage) {
    enhanceHomeRepostEntry();
    const homeObserver = new MutationObserver(enhanceHomeRepostEntry);
    homeObserver.observe(document.body, { childList: true, subtree: true });
  } else if (new URL(location.href).searchParams.get('share') === '1') {
    consumeRepostIntent().then(shouldOpen => {
      if (shouldOpen) openPanel('repost');
    }).catch(() => {});
  }

  if (!isHomePage) {
    const repostObserver = new MutationObserver(records => {
      if (records.every(record => host.contains(record.target))) return;
      schedulePendingActions();
    });
    repostObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'disabled', 'readonly', 'contenteditable', 'aria-disabled', 'inert']
    });
    schedulePendingActions();
  }
})();
