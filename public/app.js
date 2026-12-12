const SAMPLE = `# AI 不会替代你，但会重新定义“会工作”

我们正在经历的，不是一次普通的工具升级，而是一场关于**如何思考、如何协作**的工作方式迁移。

> 真正值得关注的，从来不是模型能回答多少问题，而是人能否提出更好的问题。

## 01 从“完成任务”到“设计任务”

过去，我们习惯把工作拆成一连串动作：查资料、写文档、做表格、发邮件。AI 出现之后，动作本身正在快速变得廉价。

人的价值开始向上游移动：

- 定义什么问题值得解决
- 判断结果是否可信、是否适合当下语境
- 把零散能力组织成一套稳定流程

## 02 好工具应该让思路显形

一篇好文章，不只是信息正确。它还要有呼吸、有重点、有一条能让读者跟下去的线。

| 排版元素 | 它解决的问题 |
| --- | --- |
| 标题层级 | 我现在读到哪里 |
| 段落留白 | 什么时候停一下 |
| 引用强调 | 什么值得记住 |

### 写在最后

工具的终点不是替你表达，而是让你的表达更接近它本来的样子。

---

愿每一次发布，都配得上你投入的注意力。`;

const localStore = MoliLocalStore.createShared(() => window.localStorage, {
  markdown: SAMPLE, theme: 'clear', author: '墨流编辑台'
});
const state = { ...MoliLocalStore.normalizeDocument({ version: 1, mode: 'write', markdown: SAMPLE,
  theme: 'clear', author: '墨流编辑台' }), saveTimer: null };
let baseDocument = MoliLocalStore.normalizeDocument(state);
let baseRevision = null;
let saveInFlight = null;
let saveConflict = null;
let replaceCurrentAll = false;
let editorReady = false;
let draftsSession = 0;
let draftPreviewSession = 0;
let draftDeletion = null;
let deletingDraft = false;
let draftsView = { drafts: [], issue: '', ready: false, unreadable: false };
let restoringDraft = false;
let localDraftSave = null;
let markdownReplacement = false;
let backupImportInFlight = false;
let conflictActionInFlight = false;
const editCounts = { mode: 0, theme: 0, rhythm: 0, fontSize: 0, contentWidth: 0 };
let acknowledgedEdits = { ...editCounts };
const changedEditGroups = (since = acknowledgedEdits) => Object.keys(editCounts).filter(key => editCounts[key] !== since[key]);
let preserveCurrentOnSave = false;
let lastSaveError = '';
let contentRevision = 0;
let contentImportRequest = 0;

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const markdownInput = $('#markdownInput');
const articleContent = $('#articleContent');
const articlePreview = $('#articlePreview');
const articleTitle = $('#articleTitle');
const authorInput = $('#authorInput');
const digestInput = $('#digestInput');
const tablePreview = MoliTablePreview.create(articleContent);
const imageInspection = MoliImageInspection.create({ button: $('#imageInspectionButton'), dialog: $('#imageInspectionModal'),
  list: $('#imageInspectionList'), count: $('#imageInspectionCount'), empty: $('#imageInspectionEmpty'),
  status: $('#imageInspectionStatus'), preview: articlePreview, content: articleContent });
const articleOutline = MoliArticleOutline.create({ button: $('#outlineButton'), dialog: $('#outlineModal'),
  list: $('#outlineList'), count: $('#outlineCount'), empty: $('#outlineEmpty'), top: $('#outlineTop'), notice: $('#outlineNotice'),
  status: $('#outlineStatus'), preview: articlePreview, content: articleContent, title: articleTitle });

const sourceFind = MoliSourceFind.create({ editor: markdownInput, button: $('#sourceFindButton'), panel: $('#sourceFindPanel'),
  query: $('#sourceQuery'), replacement: $('#sourceReplacement'), previous: $('#sourceFindPrevious'), next: $('#sourceFindNext'),
  replace: $('#sourceReplace'), all: $('#sourceReplaceAll'), close: $('#sourceFindClose'), status: $('#sourceFindStatus'),
  writeMode: () => state.mode === 'write', available: () => editorReady && state.mode === 'write'
    && !markdownInput.disabled && !markdownInput.readOnly });

const selectionFormat = MoliSelectionFormat.create({ editor: markdownInput, toolbar: $('#selectionFormat'),
  status: $('#selectionFormatStatus'), available: () => editorReady && state.mode === 'write'
    && !markdownInput.disabled && !markdownInput.readOnly });

const backupDraftPicker = MoliBackupDrafts.create({ button: $('#findBackupDraftButton'), input: $('#backupHistoryFileInput'),
  dialog: $('#backupDraftModal'), select: $('#backupDraftSelect'), filename: $('#backupDraftFilename'), summary: $('#backupDraftSummary'),
  source: $('#backupDraftSource'), details: $('#backupDraftDetails'), notice: $('#backupDraftNotice'),
  status: $('#backupDraftStatus'), confirm: $('#confirmBackupDraft'), available: () => editorReady && !backupImportInFlight,
  readFile: async file => { try { return await MoliTextFile.readTextFile(file); } catch (error) { throw Error(MoliTextFile.fileErrorMessage(error)); } },
  saveDraft: (document, title) => localStore.saveDraft(document, title), sanitize: sanitizeImportedHtml,
  busyChanged: busy => { backupImportInFlight = busy; $('#importBackupButton').disabled = busy; $('#backupFileInput').disabled = busy; },
  saved: async () => {
    try { if ($('#draftsModal').open) await showDrafts(); }
    catch { toast('所选文章已存入本地草稿，请重新打开草稿箱查看'); return; }
    toast('所选备份文章已加入本地草稿，本页内容未替换');
  }, failed: error => toast(error.message || '所选文章保存失败，本页和原文件保留，请重试', 'error') });

function escapeHtml(value = '') {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function parseMarkdown(source) {
  return MoliInlineMarkdown.renderDocument(source, { allowDataImages: false });
}

function sanitizeImportedHtml(html, sourceUrl) {
  return MoliArticleHtml.sanitizeHtml(html, { baseUrl: sourceUrl, requireContent: true });
}

function getTitleFromMarkdown(markdown) {
  return MoliInlineMarkdown.documentTitle(markdown) || '未命名文章';
}

function createInsertNote() {
  const text = $('#insertContent').value.trim();
  if (!text) return '';
  return `<div class="insert-note">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
}

function updateStyleSelection() {
  for (const [selector, valueKey, selectedValue, className] of [
    ['.theme-card', 'theme', state.theme, 'selected'],
    ['#rhythmControl button', 'rhythm', state.rhythm, 'active'],
    ['.device-switch button', 'width', articlePreview.classList.contains('wide') ? 'wide' : 'mobile', 'active']
  ]) {
    $$(selector).forEach(button => {
      const selected = button.dataset[valueKey] === selectedValue;
      button.classList.toggle(className, selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }
  $('#rhythmValue').textContent = ({ compact: '紧凑', relaxed: '舒展', airy: '留白' })[state.rhythm];
}

function render() {
  let content;
  let title;
  if (state.mode === 'repost' && state.importedHtml) {
    const note = createInsertNote();
    const position = $('input[name="position"]:checked').value;
    content = position === 'top' ? note + state.importedHtml : state.importedHtml + note;
    title = state.importedMeta?.title || '转载文章';
  } else {
    content = parseMarkdown(state.markdown);
    title = getTitleFromMarkdown(state.markdown);
  }
  articleContent.innerHTML = content;
  articleTitle.textContent = title;
  $('#articleAuthor').textContent = state.author || '未署名';
  articlePreview.className = `phone-page theme-${state.theme}` + (articlePreview.classList.contains('wide') ? ' wide' : '');
  articlePreview.style.setProperty('--article-font-size', `${state.fontSize}px`);
  articlePreview.style.setProperty('--content-width', `${state.contentWidth}%`);
  const rhythmMap = { compact: ['1.72', '12px'], relaxed: ['1.95', '18px'], airy: ['2.18', '26px'] };
  articlePreview.style.setProperty('--article-line-height', rhythmMap[state.rhythm][0]);
  articlePreview.style.setProperty('--paragraph-space', rhythmMap[state.rhythm][1]);
  tablePreview.refresh();
  imageInspection.refresh();
  const reading = MoliReadingStats.measure(articleContent);
  $('#wordCount').textContent = reading ? `${reading.characters} 字 · 约 ${reading.minutes} 分钟阅读` : '字数统计暂不可用';
  updateStyleSelection();
  updateSpectrum();
  articleOutline.refresh();
  sourceFind.refresh();
  selectionFormat.refresh();
}

function updateSpectrum() {
  const blocks = [...articleContent.children];
  $('#spectrum').innerHTML = blocks.slice(0, 28).map(block => {
    const type = /^H[1-3]$/.test(block.tagName) ? 'heading' : block.tagName === 'BLOCKQUOTE' ? 'quote' : '';
    const size = Math.max(4, Math.min(22, (block.textContent || '').length / 12));
    return `<i class="${type}" style="height:${size}px"></i>`;
  }).join('');
}

function documentSnapshot() {
  return { ...state, version: 1, insertContent: $('#insertContent').value,
    position: $('input[name="position"]:checked').value };
}

function setSaveStatus(message, error = false, saving = false) {
  $('.document-state').classList.toggle('saving', saving);
  $('.document-state').classList.toggle('error', error);
  $('#saveState').textContent = message;
  $('#mobileSaveWarning').textContent = message;
  $('#mobileSaveWarning').hidden = !error;
}

function showSaveConflict(result) {
  saveConflict = result;
  clearTimeout(state.saveTimer);
  $('#saveConflict').hidden = false;
  $('#savedConflictSummary').textContent = result.found
    ? `已保存版本：${result.document.importedMeta?.title || getTitleFromMarkdown(result.document.markdown)}`
    : '已保存的记录已更改或移除。';
  setSaveStatus(result.error, true);
}

function clearSaveConflict() {
  saveConflict = null;
  $('#saveConflict').hidden = true;
}

async function persistCurrent(options = {}) {
  clearTimeout(state.saveTimer);
  if (!editorReady) return { ok: false, error: '正在读取本地内容，请稍候' };
  if (saveInFlight) {
    const previous = await saveInFlight;
    if (saveConflict || !previous.ok) return previous;
    if (!changedEditGroups().length && JSON.stringify(MoliLocalStore.normalizeDocument(documentSnapshot())) === JSON.stringify(baseDocument)) return previous;
    return persistCurrent(options);
  }
  if (saveConflict && !Object.hasOwn(options, 'overrideRevision')) return saveConflict;
  const snapshot = MoliLocalStore.normalizeDocument(documentSnapshot());
  const editsAtStart = { ...editCounts }, changedGroups = changedEditGroups();
  let followUp = false;
  saveInFlight = (async () => {
    const result = await localStore.saveDocument(snapshot, { baseDocument, baseRevision,
      preserveCurrent: preserveCurrentOnSave, replaceAll: replaceCurrentAll, changedGroups, ...options });
    if (result.ok) {
      const current = MoliLocalStore.normalizeDocument(documentSnapshot());
      const rebased = MoliLocalStore.mergeDocuments(snapshot, current, result.document, { changedGroups: changedEditGroups(editsAtStart) });
      baseDocument = result.document; baseRevision = result.revision;
      acknowledgedEdits = editsAtStart;
      preserveCurrentOnSave = false; replaceCurrentAll = false; lastSaveError = '';
      // Keep input typed during the transaction, while applying independent
      // remote changes. A newly conflicting body still requires a decision.
      if (JSON.stringify(current) !== JSON.stringify(rebased.document)) {
        try { applyDocument(rebased.document, { invalidate: false }); }
        catch {
          preserveCurrentOnSave = true;
          const conflict = { ...result, ok: false, conflict: true, found: true,
            error: '已保存的转载正文暂时无法载入，本页输入已保留；请导出备份后选择' };
          showSaveConflict(conflict); return conflict;
        }
      }
      if (!rebased.ok) {
        const conflict = { ...result, ok: false, conflict: true, found: true,
          error: '保存期间文章有新修改，本页输入已保留；请选择如何保存' };
        showSaveConflict(conflict); return conflict;
      }
      clearSaveConflict();
      followUp = changedEditGroups().length > 0 || JSON.stringify(rebased.document) !== JSON.stringify(baseDocument);
      setSaveStatus(followUp ? '正在保存…' : '所有更改已保存', false, followUp);
    } else if (result.conflict) showSaveConflict(result);
    else {
      setSaveStatus(result.error, true);
      if (lastSaveError !== result.error) toast(result.error, 'error');
      lastSaveError = result.error;
    }
    return result;
  })();
  try { return await saveInFlight; }
  finally {
    saveInFlight = null;
    if (followUp && !saveConflict) state.saveTimer = setTimeout(persistCurrent, 450);
  }
}

function markSaving(groups = ['mode']) {
  contentRevision += 1;
  for (const group of groups) editCounts[group] += 1;
  if (!editorReady || saveConflict) return;
  setSaveStatus('正在保存…', false, true);
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(persistCurrent, 450);
}

function applyDocument(document, { invalidate = true } = {}) {
  const importedHtml = document.importedHtml
    ? sanitizeImportedHtml(document.importedHtml, document.importedMeta?.sourceUrl) : '';
  if (invalidate || JSON.stringify(MoliLocalStore.normalizeDocument(documentSnapshot())) !== JSON.stringify(document)) contentRevision += 1;
  Object.assign(state, document, { importedHtml });
  for (const [element, value] of [[markdownInput, state.markdown], [authorInput, state.author], [digestInput, state.digest],
    [$('#insertContent'), state.insertContent], [$('#repostUrl'), state.importedMeta?.sourceUrl || '']]) {
    if (element.value !== value) element.value = value;
  }
  $$('input[name="position"]').forEach(input => { input.checked = input.value === state.position; });
  $('#fontSizeInput').value = state.fontSize;
  $('#fontSizeValue').textContent = `${state.fontSize} px`;
  $('#contentWidthInput').value = state.contentWidth;
  $('#contentWidthValue').textContent = `${state.contentWidth}%`;
  switchMode(state.mode);
}

function toast(message, type = '') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  $('#toastRegion').append(node);
  setTimeout(() => node.remove(), 3200);
}

function switchMode(mode) {
  state.mode = mode;
  $$('.mode-tab').forEach(tab => {
    const active = tab.dataset.mode === mode;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', active);
    tab.tabIndex = active ? 0 : -1;
  });
  $('#writeView').hidden = mode !== 'write';
  $('#repostView').hidden = mode !== 'repost';
  $('#previewModeLabel').textContent = mode === 'write' ? '手机阅读' : '转载预览';
  render();
}

async function copyRichText() {
  const button = $('#copyButton');
  if (button.disabled) return;
  const label = button.textContent;
  const restoreFocus = document.activeElement === button;
  button.disabled = true;
  button.textContent = '正在复制…';
  button.setAttribute('aria-busy', 'true');
  try {
    const exported = MoliArticleExport.capture(articleContent);
    if (navigator.clipboard && window.ClipboardItem) {
      const htmlBlob = new Blob([exported.html], { type: 'text/html' });
      const textBlob = new Blob([articleContent.innerText], { type: 'text/plain' });
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': htmlBlob, 'text/plain': textBlob })]);
    } else {
      const selection = window.getSelection();
      if (!selection) throw new Error('Selection unavailable');
      const previous = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange());
      const container = document.createElement('div');
      container.setAttribute('aria-hidden', 'true');
      container.style.cssText = 'position:fixed;left:-100000px;top:0;';
      try {
        container.appendChild(exported.element);
        document.body.appendChild(container);
        const range = document.createRange();
        range.selectNodeContents(container);
        selection.removeAllRanges(); selection.addRange(range);
        if (!document.execCommand('copy')) throw new Error('Copy not accepted');
      } finally {
        container.remove();
        selection.removeAllRanges();
        previous.forEach(saved => {
          if (saved.commonAncestorContainer.isConnected) selection.addRange(saved);
        });
      }
    }
    toast('已复制富文本，可直接粘贴到公众号编辑器');
  } catch {
    toast('复制被浏览器拦截，请在预览区手动选择内容', 'error');
  } finally {
    button.disabled = false;
    button.textContent = label;
    button.removeAttribute('aria-busy');
    if (restoreFocus && document.activeElement === document.body) button.focus({ preventScroll: true });
  }
}

function exportMarkdown() {
  if (!editorReady || state.mode !== 'write') return;
  let url, link;
  try {
    const source = markdownInput.value, encoder = new TextEncoder();
    const bytes = encoder.encode(source);
    if (new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(bytes) !== source) {
      toast('正文含无效 Unicode 字符，未生成 Markdown 文件；请保留本页内容', 'error');
      return;
    }
    const title = getTitleFromMarkdown(source).replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g, '_').trim();
    let label = '';
    // Leave room for the prefix/extension on both composed and decomposed
    // filesystems, and never split a Unicode scalar when clipping a title.
    for (const character of title) {
      const candidate = label + character;
      if (encoder.encode(candidate).length > 180 || encoder.encode(candidate.normalize('NFD')).length > 180) break;
      label = candidate;
    }
    label = label.replace(/[. ]+$/, '') || '未命名文章';
    url = URL.createObjectURL(new Blob([bytes], { type: 'text/markdown;charset=utf-8' }));
    link = document.createElement('a');
    link.href = url; link.download = `墨流-${label}.md`;
    document.body.appendChild(link); link.click();
  } catch {
    toast('Markdown 导出失败，请保留本页内容后重试', 'error');
  } finally {
    link?.remove();
    if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function exportHtml() {
  if (!editorReady) return;
  let url, link;
  try {
    const exported = MoliArticleExport.captureDocument({ metadata: $('#articleMeta'), content: articleContent,
      title: articleTitle.textContent, contentWidth: state.contentWidth });
    url = URL.createObjectURL(new Blob([exported.bytes], { type: 'text/html;charset=utf-8' }));
    link = document.createElement('a');
    link.href = url; link.download = exported.filename;
    document.body.appendChild(link); link.click();
    toast('已导出当前排版成稿；外链图片仍需联网读取');
  } catch (error) {
    toast(error.message || 'HTML 导出失败，请保留本页内容后重试', 'error');
  } finally {
    link?.remove();
    if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function replaceMarkdown(kind) {
  if (!editorReady || state.mode !== 'write' || markdownReplacement || restoringDraft || localDraftSave || conflictActionInFlight) return;
  if (!['clear', 'sample'].includes(kind)) return;
  if (saveConflict) { toast('请先处理文章冲突，本页内容未替换', 'error'); return; }
  const replacement = kind === 'clear' ? '' : SAMPLE;
  if (state.markdown === replacement) { markSaving(); return; }
  const snapshot = MoliLocalStore.normalizeDocument(documentSnapshot()), revision = contentRevision;
  const serialized = JSON.stringify(snapshot), title = kind === 'clear' ? '清空前的本页版本' : '载入示例前的本页版本';
  const current = () => revision === contentRevision && state.mode === 'write'
    && JSON.stringify(MoliLocalStore.normalizeDocument(documentSnapshot())) === serialized;
  const button = $(kind === 'clear' ? '#clearButton' : '#sampleButton'), label = button.textContent;
  const restoreFocus = document.activeElement === button;
  let applied = false;
  markdownReplacement = true;
  for (const id of ['#clearButton', '#sampleButton']) $(id).disabled = true;
  button.textContent = '保留中…'; button.setAttribute('aria-busy', 'true');
  updateDraftActions();
  clearTimeout(state.saveTimer);
  try {
    if (saveInFlight) await saveInFlight;
    if (!current()) { toast('文章已有新修改，本次操作未替换内容；请重新选择', 'error'); return; }
    if (saveConflict) { toast('请先处理文章冲突，本页内容未替换', 'error'); return; }
    const backup = await localStore.saveDraft(snapshot, title);
    if (!backup.ok) { toast(backup.error || '无法保留本页原稿，未替换内容；请先导出备份', 'error'); return; }
    if (!current()) { toast('文章已有新修改，原快照已存入草稿，本次操作未替换内容', 'error'); return; }
    const saved = await localStore.readDocument();
    if (!current()) { toast('文章已有新修改，原快照已存入草稿，本次操作未替换内容', 'error'); return; }
    if (saved.issue) { toast('暂时无法核对已保存文章，原快照已存入草稿，本页未替换；请先导出备份', 'error'); return; }
    if (saved.revision !== baseRevision) {
      showSaveConflict({ ...saved, ok: false, conflict: true,
        error: '另一页面已修改文章，本页未替换；原快照已存入草稿，请选择如何保留' });
      return;
    }
    state.markdown = replacement; markdownInput.value = replacement;
    applied = true;
    markSaving(); render();
    toast(kind === 'clear' ? '已清空，原稿已保留在本地草稿' : '已载入示例，原稿已保留在本地草稿');
  } catch {
    toast(applied ? '原稿已保留在本地草稿，替换后的预览暂时无法更新；请保留页面并导出备份'
      : '暂时无法保留或核对原稿，本页内容未替换；请先导出备份后重试', 'error');
  } finally {
    markdownReplacement = false;
    for (const id of ['#clearButton', '#sampleButton']) $(id).disabled = false;
    button.textContent = label; button.removeAttribute('aria-busy'); updateDraftActions();
    // Cancelling the replacement must not cancel ordinary autosave of input
    // typed before or during the protective snapshot.
    if (editorReady && !saveConflict && (changedEditGroups().length
      || JSON.stringify(MoliLocalStore.normalizeDocument(documentSnapshot())) !== JSON.stringify(baseDocument))) {
      clearTimeout(state.saveTimer); state.saveTimer = setTimeout(persistCurrent, 450);
    }
    if (restoreFocus && state.mode === 'write' && document.activeElement === document.body) button.focus({ preventScroll: true });
  }
}

async function importWechatArticle() {
  if ($('#importButton').disabled) return;
  const url = $('#repostUrl').value.trim();
  if (!$('#permissionCheck').checked) {
    $('#importStatus').textContent = '请先确认已获得原文转载及修改权限。'; return;
  }
  if (!url) { $('#importStatus').textContent = '请粘贴公众号文章链接。'; return; }
  const request = ++contentImportRequest;
  const revision = contentRevision;
  $('#importButton').disabled = true;
  $('#importButton').textContent = '读取中…';
  $('#importStatus').textContent = '正在解析文章正文和图片…';
  try {
    const response = await fetch('/api/wechat/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url })
    });
    const result = await response.json();
    if (request !== contentImportRequest) {
      $('#importStatus').textContent = '已跳过较早的原文读取结果。'; return;
    }
    if (revision !== contentRevision || $('#repostUrl').value.trim() !== url || !$('#permissionCheck').checked) {
      $('#importStatus').textContent = '文章或导入选择已修改，本次读取未覆盖当前内容；请检查后重新读取。'; return;
    }
    if (!response.ok) throw new Error(result.error);
    const importedHtml = sanitizeImportedHtml(result.content, result.sourceUrl);
    state.importedMeta = result;
    state.importedHtml = importedHtml;
    if (result.author) { state.author = result.author; authorInput.value = result.author; }
    if (result.digest) { state.digest = result.digest; digestInput.value = result.digest; }
    $('#importStatus').textContent = `已读取《${result.title}》，可在右侧预览并调整。`;
    render(); markSaving();
  } catch (error) {
    if (request === contentImportRequest) $('#importStatus').textContent = error.message || '读取失败，请确认链接可公开访问。';
    else $('#importStatus').textContent = '已跳过较早的原文读取结果。';
  } finally {
    $('#importButton').disabled = false;
    $('#importButton').textContent = '读取原文';
  }
}

async function checkConnection() {
  const card = $('#connectionCard');
  card.className = 'connection-card';
  $('#connectionTitle').textContent = '正在检查连接…';
  try {
    const response = await fetch('/api/health');
    const result = await response.json();
    card.classList.add(result.wechatConfigured ? 'ready' : 'error');
    $('#connectionTitle').textContent = result.wechatConfigured ? '服务端已连接公众号' : '尚未配置公众号密钥';
    $('#connectionDetail').textContent = result.wechatConfigured ? '可保存草稿；发布权限由账号决定' : '在服务端环境变量中配置 AppID 与 AppSecret';
  } catch {
    card.classList.add('error');
    $('#connectionTitle').textContent = '无法连接本地服务';
    $('#connectionDetail').textContent = '请通过 npm start 启动墨流';
  }
}

let activePublishOperation = null;
let pendingWechatDraft = null;
let publishStateBusy = false;
let publishStateError = '';
let publishStateRead = 0;

const draftView = (saved, operation = null) => saved ? {
  revision: saved.revision, mediaId: saved.mediaId || null, title: saved.title,
  unknown: saved.phase !== 'created', operation
} : null;

function updatePublishRecovery() {
  $('#publishRecovery').hidden = !pendingWechatDraft && !publishStateError;
  if (publishStateError) {
    $('#publishRecoveryTitle').textContent = '暂时无法核对草稿状态';
    $('#publishRecoveryDetail').textContent = `${publishStateError}。为保留上次提交记录，请重新检查或导出本地备份。`;
    $('#publishRecoveryId').textContent = '未确认';
  } else if (pendingWechatDraft) {
    $('#publishRecoveryTitle').textContent = pendingWechatDraft.unknown ? '草稿创建结果待核对' : '公众号草稿已创建';
    $('#publishRecoveryDetail').textContent = pendingWechatDraft.unknown
      ? `《${pendingWechatDraft.title}》已记录创建草稿操作，但结果尚未确认。请先到公众号后台核对；再次新建可能产生重复草稿。`
      : `《${pendingWechatDraft.title}》已保存为公众号草稿，但后续发布未确认。请先到公众号后台核对并继续处理；再次新建会产生另一份草稿。`;
    $('#publishRecoveryId').textContent = pendingWechatDraft.mediaId || '尚未取得';
  }
  const button = $('#confirmPublishButton');
  button.disabled = Boolean(activePublishOperation || pendingWechatDraft || publishStateBusy || publishStateError);
  button.setAttribute('aria-busy', String(Boolean(activePublishOperation || publishStateBusy)));
  if (!activePublishOperation) button.textContent = publishStateBusy ? '正在核对上次提交…'
    : publishStateError ? '请先重新检查'
      : pendingWechatDraft ? (pendingWechatDraft.unknown ? '结果未确认，请先核对' : '草稿已创建，请先核对') : '保存到公众号草稿';
  $('#newWechatDraft').disabled = Boolean(activePublishOperation || publishStateBusy);
  $('#newWechatDraft').textContent = publishStateError ? '重新检查' : '另建一份草稿';
}

function applyDraftRecord(saved) {
  publishStateRead += 1;
  publishStateBusy = false;
  publishStateError = '';
  pendingWechatDraft = draftView(saved);
  updatePublishRecovery();
}

async function restoreWechatDraft() {
  const ticket = ++publishStateRead;
  publishStateBusy = true;
  updatePublishRecovery();
  try {
    const result = await localStore.readWechatDraft();
    if (ticket !== publishStateRead) return;
    if (!result.ok) throw new Error(result.error);
    pendingWechatDraft = draftView(result.state);
    publishStateError = '';
  } catch (error) {
    if (ticket === publishStateRead) publishStateError = error.message || '无法读取草稿提交记录';
  } finally {
    if (ticket === publishStateRead) { publishStateBusy = false; updatePublishRecovery(); }
  }
}

async function reviewWechatDraft() {
  if (activePublishOperation || publishStateBusy) return;
  if (publishStateError) return restoreWechatDraft();
  if (!pendingWechatDraft) return;
  const ticket = ++publishStateRead, revision = pendingWechatDraft.revision;
  publishStateBusy = true;
  updatePublishRecovery();
  try {
    const result = await localStore.releaseWechatDraft(revision);
    if (ticket !== publishStateRead) return;
    if (result.ok || result.conflict) {
      pendingWechatDraft = draftView(result.state);
      publishStateError = '';
    } else throw new Error(result.error);
  } catch (error) {
    if (ticket === publishStateRead) publishStateError = error.message || '无法更新草稿提交记录';
  } finally {
    if (ticket === publishStateRead) {
      publishStateBusy = false;
      updatePublishRecovery();
      if (!pendingWechatDraft && !publishStateError) $('#confirmPublishButton').focus();
    }
  }
}

function rememberDraftState(operation, focus = false) {
  if (operation.stateSuperseded) return;
  if (operation.claimRevision && !operation.claimReleased) {
    pendingWechatDraft = {
      revision: operation.claimRevision, mediaId: operation.draftMediaId || null,
      title: operation.title, unknown: !operation.draftMediaId, operation
    };
  } else if (pendingWechatDraft?.operation === operation) pendingWechatDraft = null;
  else return;
  publishStateRead += 1;
  publishStateBusy = false;
  updatePublishRecovery();
  if (focus && pendingWechatDraft && $('#publishModal').open) $('#publishRecoveryTitle').focus();
}

function cancelPublishOperation() {
  const operation = activePublishOperation;
  if (!operation || operation.finished || operation.cancelled) return;
  operation.cancelled = true;
  rememberDraftState(operation);
  operation.controller.abort();
  toast('已停止后续操作；已发出的请求请到公众号核对结果', 'error');
}

async function publishToWechat(event) {
  event.preventDefault();
  const button = $('#confirmPublishButton');
  if (event.submitter !== button || button.disabled || activePublishOperation || pendingWechatDraft || publishStateBusy || publishStateError) return;
  const operation = { controller: new AbortController(), cancelled: false, finished: false };
  activePublishOperation = operation;
  publishStateRead += 1;
  updatePublishRecovery();
  const publishNow = $('#publishNow').checked;
  const ensureCurrent = () => {
    if (operation.cancelled || !$('#publishModal').open) throw new DOMException('Operation cancelled', 'AbortError');
  };
  button.textContent = '正在记录草稿提交…';
  const article = {
    title: articleTitle.textContent, author: state.author,
    digest: state.digest || MoliInlineMarkdown.truncateText(articleContent.innerText, 100),
    content: articleContent.innerHTML,
    sourceUrl: state.mode === 'repost' ? state.importedMeta?.sourceUrl || '' : '',
    thumbMediaId: $('#thumbMediaId').value.trim(), openComment: $('#openComment').checked
  };
  operation.title = article.title;
  try {
    article.content = MoliArticleExport.capture(articleContent).html;
    const draftBody = JSON.stringify(article);
    const claim = await localStore.claimWechatDraft(operation.title);
    if (!claim.ok) {
      if (claim.conflict) applyDraftRecord(claim.state);
      else publishStateError = claim.error || '无法记录草稿提交';
      throw new Error(claim.error || '另一页面已有待核对的草稿提交，请先核对');
    }
    operation.claimRevision = claim.state.revision;
    ensureCurrent();
    operation.draftRequestStarted = true;
    button.textContent = '正在创建草稿…';
    const draftResponse = await fetch('/api/wechat/draft', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: draftBody, signal: operation.controller.signal
    });
    const draft = await draftResponse.json();
    if (!draftResponse.ok && draft?.draftOutcome === 'not_created') operation.draftOutcome = 'not_created';
    if (draftResponse.ok && typeof draft?.media_id === 'string' && draft.media_id.trim()) {
      operation.draftMediaId = draft.media_id;
      const receipt = await localStore.completeWechatDraft(operation.claimRevision, draft.media_id);
      if (!receipt.ok) {
        if (receipt.conflict) { applyDraftRecord(receipt.state); operation.stateSuperseded = true; }
        throw new Error(receipt.error || '草稿已创建，但本地提交记录已变化，请先核对');
      }
    }
    ensureCurrent();
    if (!draftResponse.ok) throw new Error(draft?.error);
    if (!operation.draftMediaId) throw new Error('未收到草稿标识，请到公众号核对结果');
    let success = '已保存到公众号草稿箱';
    if (publishNow && $('#publishNow').checked) {
      button.textContent = '正在提交发布…';
      const publishResponse = await fetch('/api/wechat/publish', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mediaId: draft.media_id }), signal: operation.controller.signal
      });
      const published = await publishResponse.json();
      ensureCurrent();
      if (!publishResponse.ok) throw new Error(published.error);
      const publishId = published?.publish_id;
      if (!published || typeof published !== 'object' || Array.isArray(published)
        || !((typeof publishId === 'string' && publishId.trim() && publishId === publishId.trim())
          || (Number.isSafeInteger(publishId) && publishId >= 0))) {
        throw new Error('未收到有效的发布任务标识');
      }
      success = `已提交发布，任务 ID：${publishId}`;
    }
    // All external writes are now confirmed; closing during local cleanup
    // cannot revoke those completed operations or start another remote call.
    operation.finished = true;
    const released = await localStore.releaseWechatDraft(operation.claimRevision);
    if (!released.ok) {
      if (released.conflict) { applyDraftRecord(released.state); operation.stateSuperseded = true; }
      throw new Error(released.error || '提交记录已变化，请先到公众号核对');
    }
    operation.claimReleased = true;
    rememberDraftState(operation);
    toast(success);
    $('#publishModal').close();
  } catch (error) {
    if (operation.claimRevision && (!operation.draftRequestStarted || operation.draftOutcome === 'not_created')) {
      const released = await localStore.releaseWechatDraft(operation.claimRevision);
      if (released.ok) operation.claimReleased = true;
      else if (released.conflict) { applyDraftRecord(released.state); operation.stateSuperseded = true; }
    }
    rememberDraftState(operation, !operation.cancelled);
    if (error.name === 'AbortError' || operation.cancelled) cancelPublishOperation();
    else toast(operation.draftMediaId ? `草稿已创建，后续操作未确认：${error.message || '连接中断'}。请先到公众号核对。` : error.message || '保存失败，请检查公众号配置', 'error');
  } finally {
    if (activePublishOperation === operation) activePublishOperation = null;
    updatePublishRecovery();
  }
}

function updateDraftActions() {
  const busy = Boolean(localDraftSave) || restoringDraft || markdownReplacement || deletingDraft;
  $('#saveLocalDraftButton').disabled = busy;
  $$('#draftList [data-draft-id]').forEach(button => { button.disabled = busy; });
  $$('#draftList [data-draft-delete-id]').forEach(button => { button.disabled = busy; });
}

async function saveLocalDraft() {
  if (!editorReady || restoringDraft || markdownReplacement) return;
  if (localDraftSave) return localDraftSave;
  const snapshot = documentSnapshot(), title = articleTitle.textContent;
  const button = $('#saveLocalDraftButton'), label = button.textContent;
  const restoreFocus = document.activeElement === button;
  localDraftSave = (async () => {
    try {
      const current = await persistCurrent();
      const result = await localStore.saveDraft(snapshot, title);
      if (!result.ok) { toast(result.error, 'error'); return; }
      if ($('#draftsModal').open) await showDrafts();
      if (current.conflict) { toast('草稿快照已保存；文章冲突仍待选择'); return; }
      if (!current.ok) { toast('草稿快照已保存；自动保存失败，请保留页面并备份', 'error'); return; }
      toast(result.recovered ? '已保存本地草稿，异常原始数据已另存备份' : '已保存到本地草稿');
    } catch {
      toast('草稿暂时无法保存，请保留页面并导出备份', 'error');
    } finally {
      localDraftSave = null;
      button.textContent = label;
      button.removeAttribute('aria-busy');
      updateDraftActions();
      if (restoreFocus && $('#draftsModal').open && document.activeElement === document.body) button.focus({ preventScroll: true });
    }
  })();
  button.textContent = '保存中…';
  button.setAttribute('aria-busy', 'true');
  updateDraftActions();
  return localDraftSave;
}

function draftTitleKey(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase();
}

function renderDraftList() {
  const query = draftTitleKey($('#draftSearchInput').value.trim());
  $('#clearDraftSearch').disabled = !$('#draftSearchInput').value;
  if (!draftsView.ready) return;
  const { drafts, issue, unreadable } = draftsView;
  const visible = query ? drafts.filter(draft => draftTitleKey(draft.title).includes(query)) : drafts;
  $('#draftSearchCount').textContent = unreadable ? '草稿读取失败' : `显示 ${visible.length} / ${drafts.length} 份草稿`;
  const warning = issue ? `<p class="notice">${escapeHtml(issue)}</p>` : '';
  $('#draftList').innerHTML = warning + (visible.length ? visible.map(draft => `
    <div class="draft-item">
      <div><b>${escapeHtml(draft.title)}</b><small>${draft.savedAt ? new Date(draft.savedAt).toLocaleString('zh-CN') : '时间未知'}</small></div>
      <div class="draft-item-actions"><button type="button" data-draft-preview-id="${escapeHtml(draft.id)}">查看</button><button type="button" data-draft-id="${escapeHtml(draft.id)}">恢复</button><button type="button" data-draft-delete-id="${escapeHtml(draft.id)}">删除</button></div>
    </div>`).join('') : `<div class="empty-drafts">${unreadable ? '请稍后重新打开草稿箱，或导出备份保留原始记录。' : drafts.length ? '没有匹配的草稿标题。请更换关键词或清空查找。' : '还没有本地草稿。点击“保存当前为草稿”，或在编辑时按 ⌘S 保存一份。'}</div>`);
  updateDraftActions();
}

async function showDrafts() {
  if ($('#draftDeleteModal').open && !deletingDraft) {
    draftDeletion = null;
    $('#confirmDraftDelete').disabled = true;
    $('#draftDeleteStatus').textContent = '草稿箱已刷新，请返回后重新选择要删除的草稿';
  }
  if ($('#draftPreviewModal').open) {
    draftPreviewSession += 1;
    clearDraftPreview();
    $('#draftPreviewStatus').textContent = '草稿箱已刷新，请返回草稿箱重新选择要查看的草稿';
  }
  const session = ++draftsSession;
  const opening = !$('#draftsModal').open;
  if (opening) $('#draftSearchInput').value = '';
  draftsView = { drafts: [], issue: '', ready: false, unreadable: false };
  $('#draftList').textContent = '正在读取本地草稿…';
  $('#draftSearchCount').textContent = '正在读取本地草稿…';
  renderDraftList();
  if (opening) {
    $('#draftsModal').showModal();
    $('#draftSearchInput').focus({ preventScroll: true });
  }
  let result;
  try { result = await localStore.readDrafts(); }
  catch { result = { drafts: [], unreadable: true, issue: '草稿暂时无法读取，原始记录未更改；请稍后重试或导出备份' }; }
  if (session !== draftsSession || !$('#draftsModal').open) return;
  draftsView = { ...result, ready: true };
  renderDraftList();
}

function showDraftDelete(id) {
  if (!$('#draftsModal').open || !draftsView.ready || deletingDraft || restoringDraft || localDraftSave || markdownReplacement) return;
  const target = MoliLocalStore.draftDeletionTarget(draftsView, id);
  const draft = draftsView.drafts.find(item => item.id === id);
  draftDeletion = target.ok ? { id, snapshot: target.snapshot } : null;
  $('#draftDeleteTitle').textContent = draft?.title || '删除本地草稿';
  $('#draftDeleteSummary').textContent = draft?.savedAt ? new Date(draft.savedAt).toLocaleString('zh-CN') : '保存时间未知';
  $('#draftDeleteStatus').textContent = target.ok ? '请确认要删除这份草稿。也可取消后先查看源稿。' : target.error;
  $('#confirmDraftDelete').disabled = !target.ok;
  if (!$('#draftDeleteModal').open) $('#draftDeleteModal').showModal();
}

async function confirmDraftDelete() {
  if (!draftDeletion || deletingDraft || !$('#draftDeleteModal').open) return;
  const target = draftDeletion;
  deletingDraft = true;
  const controls = $$('#draftDeleteModal button');
  controls.forEach(button => { button.disabled = true; });
  $('#draftDeleteStatus').textContent = '正在核对并删除；请稍候…';
  updateDraftActions();
  try {
    const result = await localStore.deleteDraft(target.id, target.snapshot);
    if (!$('#draftDeleteModal').open || draftDeletion !== target) return;
    if (!result.ok) {
      if (result.blocked) draftDeletion = null;
      $('#draftDeleteStatus').textContent = result.error || '删除未完成，原始记录已保留；请重试或导出备份';
      return;
    }
    const returnFocus = document.activeElement === $('#confirmDraftDelete');
    $('#draftDeleteModal').close();
    if ($('#draftsModal').open) {
      await showDrafts();
      if (returnFocus && $('#draftsModal').open && document.activeElement === document.body)
        $('#draftSearchInput').focus({ preventScroll: true });
    }
    toast('已从本地草稿箱删除；本页文章及发布记录未更改');
  } catch {
    if ($('#draftDeleteModal').open && draftDeletion === target)
      $('#draftDeleteStatus').textContent = '删除未完成，请重新读取草稿箱核对后重试或导出备份';
  } finally {
    deletingDraft = false;
    controls.forEach(button => { button.disabled = false; });
    $('#confirmDraftDelete').disabled = !draftDeletion;
    updateDraftActions();
  }
}

function clearDraftPreview() {
  $('#draftPreviewTitle').textContent = '草稿源稿预览';
  $('#draftPreviewSummary').textContent = '';
  $('#draftPreviewDetails').textContent = '';
  $('#draftPreviewSource').value = '';
  $('#draftPreviewSourceLabel').textContent = '完整源稿（只读）';
  $('#draftPreviewStatus').textContent = '';
}

async function showDraftPreview(id) {
  if (!$('#draftsModal').open) return;
  const ticket = ++draftPreviewSession, session = draftsSession;
  clearDraftPreview();
  $('#draftPreviewStatus').textContent = '正在读取这份草稿…';
  if (!$('#draftPreviewModal').open) $('#draftPreviewModal').showModal();
  let result;
  try { result = await localStore.readDrafts(); }
  catch { result = { drafts: [], unreadable: true, issue: '草稿暂时无法读取，原始记录已保留；请关闭后重试或导出备份' }; }
  if (ticket !== draftPreviewSession || session !== draftsSession
    || !$('#draftsModal').open || !$('#draftPreviewModal').open) return;
  const draft = !result.unreadable && result.drafts.find(item => item.id === id);
  if (!draft) {
    $('#draftPreviewStatus').textContent = result.issue || '这份草稿已不在当前列表，请关闭预览并刷新草稿箱后重选';
    return;
  }
  const saved = draft.document, repost = saved.mode === 'repost';
  $('#draftPreviewTitle').textContent = draft.title;
  $('#draftPreviewSummary').textContent = `${repost ? '转载' : '创作'} · ${draft.savedAt ? new Date(draft.savedAt).toLocaleString('zh-CN') : '保存时间未知'}`;
  const details = [`作者：${saved.author || '未填写'}`, `摘要：${saved.digest || '未填写'}`];
  if (repost && saved.importedMeta) details.push(`原文标题：${saved.importedMeta.title || '未填写'}`,
    `原作者：${saved.importedMeta.author || '未填写'}`, `原文摘要：${saved.importedMeta.digest || '未填写'}`,
    `来源：${saved.importedMeta.sourceUrl || '未填写'}`);
  if (saved.insertContent) details.push(`编者按（${saved.position === 'bottom' ? '文末' : '文首'}）：${saved.insertContent}`);
  $('#draftPreviewDetails').textContent = details.join('\n');
  $('#draftPreviewSourceLabel').textContent = repost ? '转载 HTML 源稿（只读，不加载图片）' : 'Markdown 源稿（只读）';
  $('#draftPreviewSource').value = repost ? saved.importedHtml : saved.markdown;
  $('#draftPreviewStatus').textContent = [result.issue, '只读查看，本页未替换。关闭后可在草稿箱另行选择“恢复”。'].filter(Boolean).join(' ');
}

async function importBackupArticle() {
  if (backupImportInFlight || !editorReady) return;
  const input = $('#backupFileInput'), file = input.files?.[0];
  if (!file) return;
  const button = $('#importBackupButton'), label = button.textContent;
  backupImportInFlight = true;
  button.disabled = true; input.disabled = true;
  button.textContent = '正在导入…'; button.setAttribute('aria-busy', 'true');
  try {
    const document = MoliBackupDocument.read(await MoliTextFile.readTextFile(file));
    if (document.importedHtml) document.importedHtml = sanitizeImportedHtml(document.importedHtml, document.importedMeta?.sourceUrl);
    const title = document.mode === 'repost' ? document.importedMeta?.title || '转载文章' : getTitleFromMarkdown(document.markdown);
    const result = await localStore.saveDraft(document, `备份：${title}`);
    if (!result.ok) { toast(result.error || '备份文章未能保存，请保留原文件重试', 'error'); return; }
    if ($('#draftsModal').open) {
      try { await showDrafts(); }
      catch { toast('文章已导入，请重新打开本地草稿查看'); return; }
    }
    toast('备份文章已加入本地草稿，本页内容未替换');
  } catch (error) {
    toast(error.message || '备份读取失败，请保留原文件重试', 'error');
  } finally {
    backupImportInFlight = false;
    button.disabled = false; input.disabled = false; input.value = '';
    button.textContent = label; button.removeAttribute('aria-busy');
  }
}

async function exportLocalData() {
  const currentPage = MoliLocalStore.normalizeDocument(documentSnapshot());
  const result = await localStore.exportData();
  if (!result.ok) { toast(result.error, 'error'); return; }
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...result.data, currentPage }, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  const date = new Date();
  const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  link.download = `墨流本地备份-${day}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('已导出本地记录及点击导出时的本页内容；之后的新修改需重新导出');
}

async function loadSavedDocument() {
  const revision = contentRevision;
  const snapshot = documentSnapshot(), title = articleTitle.textContent;
  const backup = await localStore.saveDraft(snapshot, title);
  if (!backup.ok) { toast(backup.error, 'error'); return; }
  const saved = await localStore.readDocument();
  if (revision !== contentRevision) { toast('读取期间本页有新修改，内容已保留；请重新选择', 'error'); return; }
  if (saved.issue || !saved.found) { toast(saved.issue || '没有可载入的已保存文章', 'error'); return; }
  try { applyDocument(saved.document); }
  catch { toast('已保存正文暂时无法恢复，原数据已保留；请导出备份', 'error'); return; }
  clearTimeout(state.saveTimer);
  baseDocument = saved.document; baseRevision = saved.revision;
  acknowledgedEdits = { ...editCounts };
  preserveCurrentOnSave = false; replaceCurrentAll = false;
  clearSaveConflict(); setSaveStatus('已载入保存的文章');
  toast('本页内容已另存草稿，已载入保存的文章');
}

async function resolveSaveConflict(action) {
  if (conflictActionInFlight) return;
  conflictActionInFlight = true;
  const buttons = $$('#saveConflict button');
  buttons.forEach(button => { button.disabled = true; });
  try { await action(); }
  finally { conflictActionInFlight = false; buttons.forEach(button => { button.disabled = false; }); }
}

markdownInput.value = state.markdown;
authorInput.value = state.author;
$('#articleDate').textContent = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date());

markdownInput.addEventListener('input', event => { state.markdown = event.target.value; render(); markSaving(); });
authorInput.addEventListener('input', event => { state.author = event.target.value; render(); markSaving(); });
digestInput.addEventListener('input', event => { state.digest = event.target.value; markSaving(); });
const modeTabs = $$('.mode-tab');
modeTabs.forEach(tab => {
  tab.addEventListener('click', () => { switchMode(tab.dataset.mode); markSaving(); });
  tab.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = modeTabs.indexOf(tab);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? modeTabs.length - 1
      : event.key === 'ArrowLeft' ? (index + modeTabs.length - 1) % modeTabs.length
      : event.key === 'ArrowRight' ? (index + 1) % modeTabs.length : null;
    if (next === null) return;
    event.preventDefault();
    modeTabs[next].focus();
    if (modeTabs[next].getAttribute('aria-selected') !== 'true') modeTabs[next].click();
  });
});
$('#openMarkdownFile').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', async event => {
  const [file] = event.target.files;
  if (!file) return;
  const request = ++contentImportRequest;
  const revision = contentRevision;
  event.target.value = '';
  try {
    const markdown = await MoliTextFile.readTextFile(file);
    if (request !== contentImportRequest) return;
    if (revision !== contentRevision) {
      toast('文章已修改，本次文件未覆盖当前内容；请重新选择文件', 'error'); return;
    }
    state.markdown = markdown;
    markdownInput.value = state.markdown;
    switchMode('write'); render(); markSaving(); toast(`已导入 ${file.name}`);
  } catch (error) {
    if (request === contentImportRequest) toast(`${MoliTextFile.fileErrorMessage(error)}；当前文章已保留，请重新选择文件`, 'error');
  }
});
$('#sampleButton').addEventListener('click', () => replaceMarkdown('sample'));
$('#clearButton').addEventListener('click', () => replaceMarkdown('clear'));
$('#importButton').addEventListener('click', importWechatArticle);
$('#insertContent').addEventListener('input', () => { render(); markSaving(); });
$$('input[name="position"]').forEach(input => input.addEventListener('change', () => { render(); markSaving(); }));
$$('.theme-card').forEach(card => card.addEventListener('click', () => {
  state.theme = card.dataset.theme;
  render(); markSaving(['theme']);
}));
$$('#rhythmControl button').forEach(button => button.addEventListener('click', () => {
  state.rhythm = button.dataset.rhythm;
  render(); markSaving(['rhythm']);
}));
$('#fontSizeInput').addEventListener('input', event => { state.fontSize = Number(event.target.value); $('#fontSizeValue').textContent = `${state.fontSize} px`; render(); markSaving(['fontSize']); });
$('#contentWidthInput').addEventListener('input', event => { state.contentWidth = Number(event.target.value); $('#contentWidthValue').textContent = `${state.contentWidth}%`; render(); markSaving(['contentWidth']); });
$$('.device-switch button').forEach(button => button.addEventListener('click', () => {
  articlePreview.classList.toggle('wide', button.dataset.width === 'wide');
  updateStyleSelection();
}));
$('#resetStyleButton').addEventListener('click', () => {
  state.theme = 'clear'; state.rhythm = 'relaxed'; state.fontSize = 16; state.contentWidth = 100;
  $('#fontSizeInput').value = 16; $('#contentWidthInput').value = 100;
  $('#fontSizeValue').textContent = '16 px'; $('#contentWidthValue').textContent = '100%';
  render(); markSaving(['theme', 'rhythm', 'fontSize', 'contentWidth']);
});
$('#copyButton').addEventListener('click', copyRichText);
$('#publishButton').addEventListener('click', () => { $('#publishModal').showModal(); checkConnection(); if (!activePublishOperation) restoreWechatDraft(); });
$('#publishForm').addEventListener('submit', publishToWechat);
$('#newWechatDraft').addEventListener('click', reviewWechatDraft);
$('#settingsButton').addEventListener('click', () => $('#settingsModal').showModal());
$('#draftSearchInput').addEventListener('input', renderDraftList);
$('#clearDraftSearch').addEventListener('click', () => {
  $('#draftSearchInput').value = '';
  renderDraftList();
  $('#draftSearchInput').focus({ preventScroll: true });
});
$('#draftListButton').addEventListener('click', showDrafts);
$('#railDrafts').addEventListener('click', showDrafts);
$('#saveLocalDraftButton').addEventListener('click', saveLocalDraft);
$('#exportLocalButton').addEventListener('click', exportLocalData);
$('#exportMarkdownButton').addEventListener('click', exportMarkdown);
$('#exportHtmlButton').addEventListener('click', exportHtml);
$('#importBackupButton').addEventListener('click', () => $('#backupFileInput').click());
$('#backupFileInput').addEventListener('change', importBackupArticle);
$('#loadSavedDocument').addEventListener('click', () => resolveSaveConflict(loadSavedDocument));
$('#saveConflictDraft').addEventListener('click', () => resolveSaveConflict(saveLocalDraft));
$('#keepPageChanges').addEventListener('click', () => resolveSaveConflict(async () => {
  if (!saveConflict) return;
  const result = await persistCurrent({ overrideRevision: saveConflict.revision });
  if (result.ok) toast('已保存本页修改；替换前的已保存版本已保留在草稿箱');
}));
$('#helpButton').addEventListener('click', () => toast('导入或粘贴内容 → 选择风格 → 复制到公众号，或连接接口保存草稿'));
$$('[data-close-modal]').forEach(button => button.addEventListener('click', () => {
  const dialog = button.closest('dialog');
  if (dialog.id === 'draftDeleteModal' && deletingDraft) return;
  if (dialog.id === 'publishModal') cancelPublishOperation();
  dialog.close();
}));
$('#publishModal').addEventListener('cancel', cancelPublishOperation);
$('#publishModal').addEventListener('close', () => {
  if (!$('#publishModal').open) cancelPublishOperation();
});
$('#draftsModal').addEventListener('close', () => {
  if (!$('#draftsModal').open) {
    draftsSession += 1;
    draftPreviewSession += 1;
    if ($('#draftPreviewModal').open) $('#draftPreviewModal').close();
    if ($('#draftDeleteModal').open) $('#draftDeleteModal').close();
    clearDraftPreview();
  }
});
$('#draftPreviewModal').addEventListener('close', () => {
  if (!$('#draftPreviewModal').open) { draftPreviewSession += 1; clearDraftPreview(); }
});
$('#draftDeleteModal').addEventListener('close', () => { if (!$('#draftDeleteModal').open) draftDeletion = null; });
$('#draftDeleteModal').addEventListener('cancel', event => { if (deletingDraft) event.preventDefault(); });
$('#confirmDraftDelete').addEventListener('click', confirmDraftDelete);
$('#exportBeforeDraftDelete').addEventListener('click', () => exportLocalData());
$('#draftList').addEventListener('click', event => {
  const button = event.target.closest('[data-draft-delete-id]');
  if (button) showDraftDelete(button.dataset.draftDeleteId);
});
$('#draftList').addEventListener('click', event => {
  const button = event.target.closest('[data-draft-preview-id]');
  if (button) showDraftPreview(button.dataset.draftPreviewId);
});
$('#draftList').addEventListener('click', async event => {
  const button = event.target.closest('[data-draft-id]');
  if (!button || restoringDraft || localDraftSave || markdownReplacement || deletingDraft) return;
  const revision = contentRevision, session = draftsSession, id = button.dataset.draftId;
  restoringDraft = true; button.disabled = true;
  updateDraftActions();
  try {
    if (saveInFlight) await saveInFlight;
    const { drafts, unreadable, issue } = await localStore.readDrafts();
    if (session !== draftsSession || !$('#draftsModal').open) return;
    if (revision !== contentRevision) { toast('文章已修改，本次草稿未覆盖；请重新选择', 'error'); return; }
    const draft = drafts.find(item => item.id === id);
    if (!draft || unreadable) { toast(issue || '这份草稿已更改，请重新打开草稿箱', 'error'); return; }
    const currentPage = MoliLocalStore.normalizeDocument(documentSnapshot());
    if (JSON.stringify(currentPage) !== JSON.stringify(draft.document)) {
      // The debounced autosave may not contain the text visible at the moment
      // of restore. Preserve that page separately before replacing it.
      const backup = await localStore.saveDraft(currentPage, '恢复前的本页版本');
      if (!backup.ok) { toast('恢复前无法保留本页内容，未替换文章；请导出备份后重试', 'error'); return; }
      if (session !== draftsSession || !$('#draftsModal').open) return;
      if (revision !== contentRevision) { toast('保留期间文章有新修改，本次草稿未覆盖；请重新选择', 'error'); return; }
    }
    applyDocument(draft.document);
    replaceCurrentAll = true;
    clearSaveConflict();
    $('#draftsModal').close();
    const saved = await persistCurrent();
    toast(saved.ok ? '已恢复草稿' : saved.conflict ? '草稿已恢复到本页；请在编辑区选择如何保留文章'
      : '草稿已恢复到本页；自动保存失败，请复制备份', saved.ok ? '' : 'error');
  } catch {
    toast('这份草稿正文暂时无法恢复，原数据已保留，请导出备份', 'error');
  } finally {
    restoringDraft = false; button.disabled = false;
    updateDraftActions();
  }
});
document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!$('#draftPreviewModal').open && !$('#draftDeleteModal').open) saveLocalDraft(); }
});
const stylePanel = $('#stylePanel'), styleToggle = $('#styleToggle');
const narrowStylePanel = window.matchMedia('(max-width: 1180px)');
function setStylePanelOpen(open, { restoreFocus = false } = {}) {
  const narrow = narrowStylePanel.matches;
  stylePanel.classList.toggle('open', narrow && open);
  stylePanel.inert = narrow && !open;
  styleToggle.setAttribute('aria-expanded', String(!narrow || open));
  if (restoreFocus && narrow) styleToggle.focus({ preventScroll: true });
}
function syncStylePanel() {
  const focusedInPanel = stylePanel.contains(document.activeElement);
  setStylePanelOpen(false, { restoreFocus: focusedInPanel });
}
styleToggle.addEventListener('click', () => {
  if (!narrowStylePanel.matches) return;
  const open = !stylePanel.classList.contains('open');
  setStylePanelOpen(open);
  if (open) $('#resetStyleButton').focus({ preventScroll: true });
});
$('#closeStylePanel').addEventListener('click', () => setStylePanelOpen(false, { restoreFocus: true }));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && narrowStylePanel.matches && stylePanel.classList.contains('open')
    && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    setStylePanelOpen(false, { restoreFocus: true });
  }
});
narrowStylePanel.addEventListener('change', syncStylePanel);
syncStylePanel();

const editorInitialized = (async () => {
  const restoredDocument = await localStore.readDocument();
  baseDocument = restoredDocument.document; baseRevision = restoredDocument.revision;
  let startupIssue = restoredDocument.issue;
  try { applyDocument(restoredDocument.document); }
  catch {
    preserveCurrentOnSave = true;
    applyDocument({ ...restoredDocument.document, mode: 'write', importedHtml: '', importedMeta: null });
    startupIssue = '已存转载正文暂时无法恢复，原始数据已保留；请导出备份';
  }
  if (startupIssue) { setSaveStatus(startupIssue, true); toast(startupIssue, 'error'); }
  else setSaveStatus(restoredDocument.found ? '已恢复本地内容' : '尚未保存');
  editorReady = true;
  selectionFormat.refresh();
  $('.app-shell').inert = false;
  $('#startupStatus').hidden = true;
})();
