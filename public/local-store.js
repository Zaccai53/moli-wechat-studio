(function exposeLocalStore(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliLocalStore = factory();
})(typeof globalThis === 'undefined' ? this : globalThis, function createLocalStoreModule() {
  'use strict';
  const DOCUMENT = 'moli-document';
  const DRAFTS = 'moli-drafts';
  const KEYS = [DOCUMENT, DRAFTS, 'moli-current', 'moli-theme', 'moli-author', `${DOCUMENT}-recovery`, `${DRAFTS}-recovery`];
  const string = (value, fallback = '') => typeof value === 'string' ? value : fallback;
  const theme = value => ['clear', 'zen', 'pulse'].includes(value) ? value : 'clear';
  const bounded = (value, fallback, min, max) => typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value)) : fallback;

  function normalizeDocument(value) {
    if (!value || value.version !== 1 || typeof value.markdown !== 'string'
      || !['write', 'repost'].includes(value.mode)
      || (value.importedHtml !== undefined && typeof value.importedHtml !== 'string')) return null;
    const meta = value.importedMeta;
    return {
      version: 1, mode: value.mode, markdown: value.markdown,
      importedHtml: string(value.importedHtml),
      importedMeta: meta && typeof meta === 'object' ? {
        title: string(meta.title), author: string(meta.author), digest: string(meta.digest), sourceUrl: string(meta.sourceUrl)
      } : null,
      theme: theme(value.theme),
      rhythm: ['compact', 'relaxed', 'airy'].includes(value.rhythm) ? value.rhythm : 'relaxed',
      fontSize: bounded(value.fontSize, 16, 14, 19),
      contentWidth: bounded(value.contentWidth, 100, 84, 100),
      author: string(value.author), digest: string(value.digest),
      insertContent: string(value.insertContent), position: value.position === 'bottom' ? 'bottom' : 'top'
    };
  }

  function normalizeDraft(value, index = 0) {
    if (!value || typeof value !== 'object') return null;
    const document = normalizeDocument(value.document || {
      version: 1, mode: 'write', markdown: value.markdown, theme: value.theme, author: value.author
    });
    if (!document) return null;
    const rawId = String(value.id ?? '');
    return {
      id: /^[a-zA-Z0-9_-]{1,100}$/.test(rawId) ? rawId : `legacy-${index}`,
      title: string(value.title, '未命名文章'),
      savedAt: typeof value.savedAt === 'string' && Number.isFinite(Date.parse(value.savedAt)) ? value.savedAt : '',
      document
    };
  }

  function storageError(error) {
    if (error?.code === 'MOLI_RECOVERY_CONFLICT') return error.message;
    return error?.name === 'QuotaExceededError'
      ? '本地存储空间不足，未保存；请保留页面并复制内容备份'
      : '无法访问本地存储，未保存；请保留页面并复制内容备份';
  }

  function create(getStorage, defaults = {}) {
    const fallback = normalizeDocument({ version: 1, mode: 'write', markdown: '', ...defaults });
    const resultError = error => ({ ok: false, error: storageError(error) });

    function readDocument() {
      try {
        const storage = getStorage();
        const raw = storage.getItem(DOCUMENT);
        if (raw !== null) {
          let document;
          try { document = normalizeDocument(JSON.parse(raw)); } catch { /* Preserve malformed data. */ }
          if (document) return { document, found: true, issue: '' };
          return { document: { ...fallback }, found: false, issue: '自动保存数据异常，原始记录已保留；可继续编辑或导出备份' };
        }
        const markdown = storage.getItem('moli-current');
        return {
          document: { ...fallback, markdown: markdown ?? fallback.markdown,
            theme: theme(storage.getItem('moli-theme') ?? fallback.theme),
            author: storage.getItem('moli-author') ?? fallback.author },
          found: markdown !== null, issue: ''
        };
      } catch {
        return { document: { ...fallback }, found: false, issue: '无法读取本地存储，本页内容仍可编辑；请及时复制备份' };
      }
    }

    function readDrafts() {
      try {
        const raw = getStorage().getItem(DRAFTS);
        let items;
        try { items = raw === null ? [] : JSON.parse(raw); } catch { /* Keep original bytes for recovery. */ }
        if (!Array.isArray(items)) return { drafts: [], raw, damaged: true, issue: '草稿数据异常，原始记录已保留；可导出备份' };
        const ids = new Set();
        const drafts = items.map((item, index) => {
          const draft = normalizeDraft(item, index);
          if (draft && ids.has(draft.id)) draft.id = `legacy-${index}-${draft.id}`;
          if (draft) ids.add(draft.id);
          return draft;
        }).filter(Boolean);
        const damaged = drafts.length !== items.length;
        return { drafts, raw, items, damaged, issue: damaged ? '部分草稿无法读取，原始记录已保留；可导出备份' : '' };
      } catch (error) {
        return { drafts: [], issue: storageError(error), unreadable: true };
      }
    }

    function preserveDamaged(storage, key, raw) {
      const backupKey = `${key}-recovery`;
      const backup = storage.getItem(backupKey);
      if (backup !== null && backup !== raw) throw Object.assign(
        new Error('已有不同的恢复副本，未覆盖原数据；请先导出备份后整理本地数据'), { code: 'MOLI_RECOVERY_CONFLICT' });
      if (backup === null) storage.setItem(backupKey, raw);
    }

    function saveDocument(value, { preserveCurrent = false } = {}) {
      const document = normalizeDocument(value);
      if (!document) return { ok: false, error: '当前文章数据无法保存，请先复制内容备份' };
      try {
        const storage = getStorage();
        const raw = storage.getItem(DOCUMENT);
        let previous;
        try { previous = raw === null ? null : normalizeDocument(JSON.parse(raw)); } catch { /* Back up before replacement. */ }
        if (raw !== null && (!previous || preserveCurrent)) preserveDamaged(storage, DOCUMENT, raw);
        storage.setItem(DOCUMENT, JSON.stringify(document));
        return { ok: true };
      } catch (error) { return resultError(error); }
    }

    function saveDraft(value, title) {
      const document = normalizeDocument(value);
      if (!document) return { ok: false, error: '当前文章数据无法保存，请先复制内容备份' };
      const loaded = readDrafts();
      if (loaded.unreadable) return { ok: false, error: loaded.issue };
      try {
        const storage = getStorage();
        if (loaded.damaged) preserveDamaged(storage, DRAFTS, loaded.raw);
        const item = { id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          title: string(title, '未命名文章'), savedAt: new Date().toISOString(), document };
        const previous = loaded.damaged ? loaded.drafts : loaded.items;
        storage.setItem(DRAFTS, JSON.stringify([item, ...previous].slice(0, 20)));
        return { ok: true, recovered: loaded.damaged };
      } catch (error) { return resultError(error); }
    }

    function exportData() {
      try {
        const storage = getStorage();
        const values = {};
        for (const key of KEYS) {
          const raw = storage.getItem(key);
          if (raw !== null) values[key] = raw;
        }
        return { ok: true, data: { format: 'moli-local-backup', version: 1, exportedAt: new Date().toISOString(), values } };
      } catch (error) { return resultError(error); }
    }

    return { readDocument, readDrafts, saveDocument, saveDraft, exportData };
  }
  return { create, normalizeDocument, normalizeDraft };
});
