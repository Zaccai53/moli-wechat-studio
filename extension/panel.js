'use strict';

let requestCounter = 0;
const pending = new Map();
const $ = selector => document.querySelector(selector);
let tailImage = null;
let markdownRevision = 0;
let markdownFileRequest = 0;
let tailImageRequest = 0;
const editedSettings = new Set();
let settingsLoadState = 'loading';
const pendingSettings = new Map();
let settingsEditRevision = 0;
let settingsSaveInFlight = null;
let settingsRevision = -1;
let pendingRemoteSettings = null;
const SETTINGS_READ_ERROR = '默认设置读取失败，未覆盖已存数据；当前输入仍保留，请先复制备份后重新打开面板';
const DEFAULT_SETTINGS = {
  titleMode: 'prefix',
  customTitle: '',
  noteTitle: '编者荐语',
  note: '',
  insertBody: true,
  bodyNote: '',
  nativePosition: 'top',
  tailImage: null
};
let persistTimer;

function collectSettings() {
  return {
    titleMode: document.querySelector('input[name="titleMode"]:checked')?.value || DEFAULT_SETTINGS.titleMode,
    customTitle: $('#customTitle').value,
    noteTitle: $('#noteTitle').value,
    note: $('#note').value,
    insertBody: $('#insertBody').checked,
    bodyNote: $('#bodyNote').value,
    nativePosition: document.querySelector('input[name="nativePosition"]:checked')?.value || DEFAULT_SETTINGS.nativePosition,
    tailImage
  };
}

function receiveSettingsSnapshot(settings, revision) {
  if (!Number.isSafeInteger(revision) || revision < 0 || revision <= settingsRevision || settingsLoadState === 'failed') return;
  settingsRevision = revision;
  if (settingsLoadState === 'loading') pendingRemoteSettings = { settings, revision };
  else applySettings(settings, { preserve: editedSettings });
}

async function persistSettings() {
  clearTimeout(persistTimer);
  if (!globalThis.chrome?.storage?.local) return;
  if (settingsLoadState !== 'ready') {
    if (settingsLoadState === 'failed') showStatus(SETTINGS_READ_ERROR, true);
    else showStatus('默认设置正在读取，当前输入暂未保存；请保持面板打开');
    return;
  }
  if (settingsSaveInFlight) return settingsSaveInFlight;
  const changes = [...pendingSettings];
  if (!changes.length) return;
  const current = collectSettings();
  const patch = Object.fromEntries(changes.map(([field]) => [field, current[field]]));
  // Large images stay available in this panel without exceeding storage quota.
  if (patch.tailImage?.dataUrl?.length > 5_500_000) patch.tailImage = null;
  let saved = false;
  settingsSaveInFlight = (async () => {
    try {
      const result = await chrome.runtime.sendMessage({ type: 'MOLI_SAVE_SETTINGS', patch });
      if (!result?.ok) throw new Error(result?.error || '默认设置保存失败');
      receiveSettingsSnapshot(result.settings, result.revision);
      for (const [field, revision] of changes) if (pendingSettings.get(field) === revision) pendingSettings.delete(field);
      saved = true;
    } catch { showStatus('默认设置保存失败，当前输入仍保留；可继续编辑后重试', true); }
  })().finally(() => {
    settingsSaveInFlight = null;
    if (saved && pendingSettings.size) schedulePersist();
  });
  return settingsSaveInFlight;
}

function schedulePersist(field) {
  if (typeof field === 'string') {
    editedSettings.add(field);
    pendingSettings.set(field, ++settingsEditRevision);
  }
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistSettings, 180);
}

globalThis.chrome?.storage?.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes.moliSettings) {
    receiveSettingsSnapshot(changes.moliSettings.newValue, changes.moliSettingsRevision?.newValue ?? 0);
  }
});

function setImageStatus(image) {
  const node = $('#tailImageStatus');
  if (!image) {
    node.textContent = '尚未选择结尾图片';
    node.classList.remove('ready');
    return;
  }
  const size = image.dataUrl ? `${(image.dataUrl.length * 0.75 / 1024).toFixed(0)} KB` : '已保存';
  node.textContent = `${image.name || '默认结尾图片'} · ${size}`;
  node.classList.add('ready');
}

function applySettings(settings, { preserve = [] } = {}) {
  const value = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const current = collectSettings();
  for (const field of preserve) value[field] = current[field];
  const titleRadio = document.querySelector(`input[name="titleMode"][value="${value.titleMode}"]`);
  if (titleRadio) titleRadio.checked = true;
  const positionRadio = document.querySelector(`input[name="nativePosition"][value="${value.nativePosition}"]`);
  if (positionRadio) positionRadio.checked = true;
  $('#customTitle').value = value.customTitle || '';
  $('#noteTitle').value = value.noteTitle ?? DEFAULT_SETTINGS.noteTitle;
  $('#note').value = value.note || '';
  $('#insertBody').checked = value.insertBody !== false;
  $('#bodyNote').value = value.bodyNote || '';
  tailImage = value.tailImage?.dataUrl ? value.tailImage : null;
  setImageStatus(tailImage);
}

async function loadSettings() {
  if (!globalThis.chrome?.storage?.local) return;
  try {
    const stored = await chrome.storage.local.get(['moliSettings', 'moliSettingsRevision']);
    const revision = Number.isSafeInteger(stored?.moliSettingsRevision) ? stored.moliSettingsRevision : 0;
    const latest = pendingRemoteSettings && pendingRemoteSettings.revision > revision
      ? pendingRemoteSettings : { settings: stored?.moliSettings, revision };
    settingsRevision = latest.revision;
    pendingRemoteSettings = null;
    applySettings(latest.settings, { preserve: editedSettings });
    settingsLoadState = 'ready';
    if (pendingSettings.size) {
      showStatus('已读取默认设置，新输入已保留');
      schedulePersist();
    }
  } catch {
    settingsLoadState = 'failed';
    showStatus(SETTINGS_READ_ERROR, true);
  }
}

function request(action, payload = {}) {
  const requestId = `moli-${Date.now()}-${requestCounter += 1}`;
  // Public import includes the 15s upstream deadline and bounded image checks.
  const timeoutMs = action === 'IMPORT_REPOST' ? 30000 : 20000;
  window.parent.postMessage({ source: 'moli-panel', requestId, action, payload }, '*');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error('公众号页面响应超时，请刷新后重试'));
    }, timeoutMs);
    pending.set(requestId, { resolve, reject, timer });
  });
}

window.addEventListener('message', event => {
  if (event.source !== window.parent || event.data?.source !== 'moli-host') return;
  if (event.data.event === 'OPEN_TAB') {
    activateTab(event.data.tab);
    return;
  }
  const item = pending.get(event.data.requestId);
  if (!item) return;
  clearTimeout(item.timer);
  pending.delete(event.data.requestId);
  event.data.ok ? item.resolve(event.data.result) : item.reject(new Error(event.data.error));
});

const STATUS_DURATION = 4200;
const STATUS_LEAVE_DURATION = 1500;
let statusTimer;
let statusHovered = false;

function scheduleStatusHide(duration = STATUS_DURATION) {
  clearTimeout(statusTimer);
  if (statusHovered) return;
  statusTimer = setTimeout(() => { $('#status').className = ''; }, duration);
}

function showStatus(message, error = false) {
  const node = $('#status');
  node.textContent = message;
  node.className = `show${error ? ' error' : ''}`;
  scheduleStatusHide();
}

$('#status').addEventListener('mouseenter', () => {
  statusHovered = true;
  clearTimeout(statusTimer);
});

$('#status').addEventListener('mouseleave', () => {
  statusHovered = false;
  if ($('#status').classList.contains('show')) scheduleStatusHide(STATUS_LEAVE_DURATION);
});

async function run(button, action, payload, loadingText) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = loadingText;
  try {
    const result = await request(action, payload);
    const warning = result.warnings?.length ? `；${result.warnings.join(' ')}` : '';
    showStatus((result.message || '操作完成') + warning);
    return result;
  } catch (error) {
    showStatus(error.message || '操作失败', true);
    return null;
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

function activateTab(tab) {
  const target = tab === 'repost' ? 'repost' : 'markdown';
  document.querySelectorAll('nav [data-tab]').forEach(item => {
    const active = item.dataset.tab === target;
    item.classList.toggle('active', active);
    item.setAttribute('aria-selected', String(active));
    item.tabIndex = active ? 0 : -1;
  });
  $('#markdownTab').hidden = target !== 'markdown';
  $('#repostTab').hidden = target !== 'repost';
}

const modeTabs = [...document.querySelectorAll('nav [data-tab]')];
modeTabs.forEach(button => {
  button.addEventListener('click', () => activateTab(button.dataset.tab));
  button.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = modeTabs.indexOf(button);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? modeTabs.length - 1
      : event.key === 'ArrowLeft' ? (index + modeTabs.length - 1) % modeTabs.length
      : event.key === 'ArrowRight' ? (index + 1) % modeTabs.length : null;
    if (next === null) return;
    event.preventDefault();
    modeTabs[next].focus();
    if (modeTabs[next].getAttribute('aria-selected') !== 'true') modeTabs[next].click();
  });
});

$('#markdown').addEventListener('input', () => { markdownRevision += 1; });
$('#openMarkdownFile').addEventListener('click', () => $('#fileInput').click());
$('#openTailImageFile').addEventListener('click', () => $('#tailImageInput').click());
$('#fileInput').addEventListener('change', async event => {
  const [file] = event.target.files;
  if (!file) return;
  const request = ++markdownFileRequest;
  const revision = markdownRevision;
  event.target.value = '';
  try {
    const markdown = await MoliTextFile.readTextFile(file);
    if (request !== markdownFileRequest) return;
    if (revision !== markdownRevision) {
      showStatus('正文已修改，本次文件未覆盖当前输入；请重新选择文件', true); return;
    }
    $('#markdown').value = markdown;
    markdownRevision += 1;
    showStatus(`已读取 ${file.name}`);
  } catch (error) {
    if (request === markdownFileRequest) showStatus(`${MoliTextFile.fileErrorMessage(error)}；当前正文已保留，请重新选择文件`, true);
  }
});

$('#tailImageInput').addEventListener('change', async event => {
  const [file] = event.target.files;
  if (!file) return;
  const request = ++tailImageRequest;
  editedSettings.add('tailImage');
  event.target.value = '';
  if (file.size > 10 * 1024 * 1024) {
    showStatus('结尾图片不能超过 10MB，原有图片已保留', true);
    return;
  }
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reader.onabort = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    });
    if (request !== tailImageRequest) return;
    tailImage = { dataUrl, name: file.name, type: file.type };
    setImageStatus(tailImage);
    schedulePersist('tailImage');
  } catch {
    if (request === tailImageRequest) showStatus('读取图片失败，原有图片已保留；请重新选择图片', true);
  }
});

$('#clearTailImage').addEventListener('click', () => {
  tailImageRequest += 1;
  tailImage = null;
  $('#tailImageInput').value = '';
  setImageStatus(null);
  schedulePersist('tailImage');
});

['customTitle', 'noteTitle', 'note', 'bodyNote'].forEach(id => {
  $(`#${id}`).addEventListener('input', () => schedulePersist(id));
});
$('#insertBody').addEventListener('change', () => schedulePersist('insertBody'));
document.querySelectorAll('input[name="titleMode"], input[name="nativePosition"]').forEach(input => {
  input.addEventListener('change', () => schedulePersist(input.name));
});

$('#applyButton').addEventListener('click', () => run($('#applyButton'), 'APPLY_MARKDOWN', {
  markdown: $('#markdown').value,
  title: $('#title').value,
  author: $('#author').value,
  options: { theme: $('#theme').value, rhythm: $('#rhythm').value }
}, '正在写入…'));

async function refreshEditorStatus() {
  const status = await request('STATUS');
  const badge = $('#editorBadge');
  const capability = $('#repostCapability');
  badge.className = '';
  capability.className = 'capability';
  if (status.nativeRepostReady) {
    if (status.nativeRepostEditorReady === false) {
      badge.textContent = '编辑器载入中';
      capability.textContent = '原文已识别，等待荐语、标题或正文编辑器就绪后继续。';
    } else if (status.nativeRepostCanModify) {
      badge.textContent = '转载可修改';
      capability.textContent = '已识别转载原文，可以填写荐语并增补正文。';
      capability.classList.add('ready');
    } else {
      badge.textContent = '仅可荐语';
      capability.textContent = '该原文不允许修改正文，将只填写公众号官方荐语。';
      capability.classList.add('readonly');
    }
    badge.classList.add('ready');
  } else if (status.nativeRepostMode) {
    badge.textContent = status.nativeRepostModal ? '选择转载文章' : '等待原文载入';
    capability.textContent = '请在公众号转载窗口搜索并选择原文。';
  } else if (status.bodyEditor && status.titleEditor) {
    badge.textContent = '编辑器已连接';
    badge.classList.add('ready');
    capability.textContent = '粘贴原文链接后，墨流会自动打开公众号转载窗口并搜索。';
  } else {
    badge.textContent = '编辑器未就绪';
  }
  return status;
}

function supplements() {
  return {
    titleMode: document.querySelector('input[name="titleMode"]:checked').value,
    customTitle: $('#customTitle').value,
    tailImage
  };
}

async function withModel(button, operation) {
  if (button.disabled) return null;
  const label = button.textContent;
  const articleUrl = $('#repostUrl').value;
  button.disabled = true;
  try {
    button.textContent = '正在准备荐语…';
    const model = await globalThis.MoliModelPanel?.beforeRepostAction();
    if (model?.proceed === false || articleUrl !== $('#repostUrl').value) {
      showStatus('本次转载操作已停止，当前输入保留；确认原文后可重新操作');
      return null;
    }
    button.textContent = label;
    const result = await operation();
    if (model?.warning) {
      showStatus('荐语未自动替换；已沿用当前荐语继续操作，请检查模型提示。', true);
      if (result) result.modelWarning = true;
    }
    return result;
  } catch (error) { showStatus(error.message || '操作失败', true); return null; }
  finally { button.disabled = false; button.textContent = label; }
}

$('#searchNativeButton').addEventListener('click', async () => {
  const result = await withModel($('#searchNativeButton'), () => run($('#searchNativeButton'), 'SEARCH_NATIVE_REPOST', {
    ...supplements(),
    url: $('#repostUrl').value,
    noteTitle: $('#noteTitle').value,
    note: $('#note').value,
    bodyNoteTitle: '编者按',
    bodyNote: $('#bodyNote').value,
    position: document.querySelector('input[name="nativePosition"]:checked').value,
    permissionConfirmed: $('#permission').checked
  }, '正在搜索…'));
  if (result && !result.modelWarning) setTimeout(() => request('CLOSE_PANEL'), 650);
});

$('#applyNativeButton').addEventListener('click', async () => {
  const result = await withModel($('#applyNativeButton'), () => run($('#applyNativeButton'), 'APPLY_NATIVE_REPOST', {
    ...supplements(),
    url: $('#repostUrl').value,
    noteTitle: $('#noteTitle').value,
    note: $('#note').value,
    insertBody: $('#insertBody').checked,
    bodyNoteTitle: '编者按',
    bodyNote: $('#bodyNote').value,
    position: document.querySelector('input[name="nativePosition"]:checked').value,
    permissionConfirmed: $('#permission').checked
  }, '正在应用…'));
  if (result?.pendingSelection) setTimeout(() => request('CLOSE_PANEL'), 650);
  else if (result) refreshEditorStatus();
});

$('#importButton').addEventListener('click', async () => {
  if (!$('#permission').checked) { showStatus('请先确认已获得转载及修改权限', true); return; }
  return withModel($('#importButton'), () => run($('#importButton'), 'IMPORT_REPOST', {
  ...supplements(),
  url: $('#repostUrl').value,
  noteTitle: $('#noteTitle').value,
  note: $('#note').value,
  bodyNote: $('#bodyNote').value,
  position: document.querySelector('input[name="nativePosition"]:checked').value,
  permissionConfirmed: $('#permission').checked
}, '正在读取原文…'));
});

$('#saveButton').addEventListener('click', () => run($('#saveButton'), 'SAVE_DRAFT', {}, '正在保存…'));
$('#publishButton').addEventListener('click', () => run($('#publishButton'), 'OPEN_PUBLISH', {}, '正在打开…'));
$('#closeButton').addEventListener('click', () => request('CLOSE_PANEL'));

Promise.all([loadSettings(), refreshEditorStatus()]).catch(() => { $('#editorBadge').textContent = '连接失败'; });
