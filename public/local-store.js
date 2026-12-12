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
    if (['MOLI_RECOVERY_CONFLICT', 'MOLI_STORAGE_DATA'].includes(error?.code)) return error.message;
    return error?.name === 'QuotaExceededError'
      ? '本地存储空间不足，未保存；请保留页面并复制内容备份'
      : '无法访问本地存储，未保存；请保留页面并复制内容备份';
  }

  // Only explicit, unique IDs identify a removable record. Derived legacy IDs
  // depend on array positions and must not shift underneath another page.
  function draftDeletionTarget(loaded, id) {
    const refuse = error => ({ ok: false, blocked: true, error });
    if (loaded.unreadable || loaded.damaged || !Array.isArray(loaded.items))
      return refuse('草稿批次无法完整核对，未删除；请先导出备份');
    const ids = new Set();
    for (const item of loaded.items) {
      if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id)
        || ids.has(item.id) || !normalizeDraft(item))
        return refuse('草稿含旧式、重复或无效标识，未删除；请先导出备份');
      ids.add(item.id);
    }
    const item = loaded.items.find(value => value.id === id);
    if (!item) return refuse('这份草稿已不在列表，未删除；请刷新草稿箱后重选');
    return { ok: true, snapshot: JSON.stringify(item) };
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
  // Article fields travel together: a new body must not inherit an old note,
  // author or source. Independent layout changes can safely merge across tabs.
  const DOCUMENT_GROUPS = [
    ['mode', 'markdown', 'importedHtml', 'importedMeta', 'author', 'digest', 'insertContent', 'position'],
    ['theme'], ['rhythm'], ['fontSize'], ['contentWidth']
  ];
  const sameGroup = (left, right, keys) => JSON.stringify(keys.map(key => left[key])) === JSON.stringify(keys.map(key => right[key]));
  function mergeDocuments(base, local, saved, { overwrite = false, replaceAll = false, changedGroups = [] } = {}) {
    base = normalizeDocument(base); local = normalizeDocument(local); saved = normalizeDocument(saved);
    if (!base || !local || !saved) return { ok: false };
    const document = { ...saved };
    const conflicts = [];
    const touched = new Set(Array.isArray(changedGroups) ? changedGroups : []);
    for (const keys of DOCUMENT_GROUPS) {
      const changed = replaceAll || touched.has(keys[0]) || !sameGroup(base, local, keys);
      if (!changed) continue;
      if (!overwrite && !sameGroup(base, saved, keys) && !sameGroup(local, saved, keys)) conflicts.push(keys[0]);
      for (const key of keys) document[key] = local[key];
    }
    return { ok: conflicts.length === 0, document, conflicts };
  }

  const DATABASE = 'moli-local-v1';
  const RECORD_KEYS = ['document', 'drafts', 'document-meta', 'drafts-meta',
    'document-legacy', 'drafts-legacy', 'document-recovery', 'drafts-recovery', 'wechat-draft-state'];
  const identifier = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const dataError = () => Object.assign(new Error('本地存储数据异常，未覆盖原数据；请导出备份'), { code: 'MOLI_STORAGE_DATA' });

  function createShared(getStorage, defaults = {}, { indexedDB = globalThis.indexedDB } = {}) {
    const fallback = normalizeDocument({ version: 1, mode: 'write', markdown: '', ...defaults });
    const legacy = create(getStorage, defaults);
    const failed = error => ({ ok: false, error: storageError(error) });
    let opening, connection;
    function invalidate(db) {
      if (connection === db) { opening = null; connection = null; }
    }

    function open() {
      if (!opening) opening = new Promise((resolve, reject) => {
        if (!indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
        const request = indexedDB.open(DATABASE, 1);
        let blocked = false;
        request.onupgradeneeded = () => request.result.createObjectStore('records');
        request.onerror = () => reject(request.error);
        request.onblocked = () => { blocked = true; reject(new Error('Local database upgrade blocked')); };
        request.onsuccess = () => {
          const db = request.result;
          if (blocked) { db.close(); return; }
          connection = db;
          db.onclose = () => invalidate(db);
          db.onversionchange = () => { db.close(); invalidate(db); };
          resolve(db);
        };
      }).catch(error => { opening = null; throw error; });
      return opening;
    }

    // All reads and writes of an operation share one native transaction.
    // Do not await inside the request callback: that would close an IDB tx.
    async function transact(mode, operation) {
      const db = await open();
      return new Promise((resolve, reject) => {
        let tx;
        try { tx = db.transaction('records', mode); }
        catch (error) {
          // No transaction began. Report this operation's failure, then let
          // the next explicit operation reopen; never replay a write here.
          if (error?.name === 'InvalidStateError') invalidate(db);
          throw error;
        }
        const store = tx.objectStore('records');
        const values = {};
        let pending = RECORD_KEYS.length, result, failure;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(failure || tx.error || new Error('Local transaction aborted'));
        tx.onerror = () => { failure ||= tx.error; };
        for (const key of RECORD_KEYS) {
          const request = store.get(key);
          request.onsuccess = () => {
            values[key] = request.result;
            if (--pending) return;
            try { result = operation(values, (name, value) => { values[name] = value; store.put(value, name); }); }
            catch (error) {
              failure = error;
              // A native request may already have aborted this transaction.
              // Aborting it again throws and must not escape the event handler.
              try { tx.abort(); } catch { /* onabort still settles the operation. */ }
            }
          };
        }
      });
    }

    function metadata(values, kind) {
      const meta = values[`${kind}-meta`];
      if (meta !== undefined && (!meta || meta.version !== 1 || typeof meta.everSaved !== 'boolean')) throw dataError();
      return meta;
    }

    async function initialize(kind) {
      const initialized = await transact('readonly', values => Boolean(metadata(values, kind)));
      if (initialized) return;
      const keys = kind === 'document' ? [DOCUMENT, 'moli-current', 'moli-theme', 'moli-author', `${DOCUMENT}-recovery`]
        : [DRAFTS, `${DRAFTS}-recovery`];
      const raw = {}, storage = getStorage();
      for (const key of keys) { const value = storage.getItem(key); if (value !== null) raw[key] = value; }
      // Another tab may finish migration while these legacy reads are pending.
      // Re-check inside the write transaction before importing any old bytes.
      await transact('readwrite', (values, put) => {
        if (metadata(values, kind)) return;
        const key = kind === 'document' ? DOCUMENT : DRAFTS;
        put(`${kind}-legacy`, raw);
        if (raw[`${key}-recovery`] !== undefined) put(`${kind}-recovery`, raw[`${key}-recovery`]);
        let saved = raw[key];
        if (kind === 'document' && saved === undefined) {
          const restored = create(() => ({ getItem: name => raw[name] ?? null }), defaults).readDocument();
          if (restored.found) saved = JSON.stringify(restored.document);
        }
        if (saved !== undefined) put(kind, kind === 'document' ? { revision: identifier(), raw: saved } : saved);
        put(`${kind}-meta`, { version: 1, everSaved: saved !== undefined });
      });
    }

    function documentRecord(values) {
      const record = values.document;
      if (record !== undefined && (!record || typeof record.revision !== 'string' || !record.revision
        || typeof record.raw !== 'string')) throw dataError();
      return record;
    }
    function parseDocument(record) {
      try { return record ? normalizeDocument(JSON.parse(record.raw)) : null; } catch { return null; }
    }
    function readSaved(values) {
      const meta = metadata(values, 'document'), record = documentRecord(values);
      const document = parseDocument(record);
      const removed = !record && meta?.everSaved;
      return { document: document || { ...fallback, ...(removed ? { markdown: '', author: '' } : {}) },
        revision: record?.revision ?? null, found: Boolean(document),
        issue: record && !document ? '自动保存数据异常，原始记录已保留；可继续编辑或导出备份'
          : removed ? '已保存的文章记录已移除，本页未从旧数据恢复；可导出备份' : '' };
    }
    function readHistory(values) {
      const raw = values.drafts;
      if (raw !== undefined && typeof raw !== 'string') throw dataError();
      return create(() => ({ getItem: key => key === DRAFTS ? raw ?? null : null })).readDrafts();
    }
    function preserve(values, put, kind, raw) {
      const key = `${kind}-recovery`, previous = values[key];
      if (previous !== undefined && previous !== raw) throw Object.assign(
        new Error('已有不同的恢复副本，未覆盖原数据；请先导出备份后整理本地数据'), { code: 'MOLI_RECOVERY_CONFLICT' });
      if (previous === undefined) put(key, raw);
    }
    function appendDraft(values, put, document, title, originalRaw) {
      const loaded = readHistory(values);
      if (loaded.damaged) preserve(values, put, 'drafts', loaded.raw);
      const item = { id: identifier(), title: string(title, '未命名文章'), savedAt: new Date().toISOString(), document,
        ...(originalRaw !== undefined ? { originalRaw } : {}) };
      put('drafts', JSON.stringify([item, ...(loaded.damaged ? loaded.drafts : loaded.items)].slice(0, 20)));
      put('drafts-meta', { version: 1, everSaved: true });
      return { ok: true, recovered: loaded.damaged };
    }

    function wechatDraft(values) {
      const value = values['wechat-draft-state'];
      if (value === undefined) return null;
      if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1
        || typeof value.revision !== 'string' || !value.revision
        || !['unknown', 'created', 'clear'].includes(value.phase) || typeof value.title !== 'string'
        || (value.phase !== 'clear' && !value.title.trim())
        || (value.phase === 'created' && (typeof value.mediaId !== 'string' || !value.mediaId.trim()))) throw dataError();
      return value.phase === 'clear' ? null : value;
    }
    async function readWechatDraft() {
      try { return await transact('readonly', values => ({ ok: true, state: wechatDraft(values) })); }
      catch (error) { return failed(error); }
    }
    async function claimWechatDraft(title) {
      if (typeof title !== 'string' || !title.trim()) return failed(dataError());
      try { return await transact('readwrite', (values, put) => {
        const previous = wechatDraft(values);
        if (previous) return { ok: false, conflict: true, state: previous };
        const state = { version: 1, revision: identifier(), phase: 'unknown', title, startedAt: new Date().toISOString() };
        put('wechat-draft-state', state);
        return { ok: true, state };
      }); } catch (error) { return failed(error); }
    }
    async function completeWechatDraft(revision, mediaId) {
      if (typeof revision !== 'string' || !revision || typeof mediaId !== 'string' || !mediaId.trim()) return failed(dataError());
      try { return await transact('readwrite', (values, put) => {
        const state = wechatDraft(values);
        if (!state || state.revision !== revision) return { ok: false, conflict: true, state };
        const saved = { ...state, phase: 'created', mediaId };
        put('wechat-draft-state', saved);
        return { ok: true, state: saved };
      }); } catch (error) { return failed(error); }
    }
    async function releaseWechatDraft(revision) {
      if (typeof revision !== 'string' || !revision) return failed(dataError());
      try { return await transact('readwrite', (values, put) => {
        const state = wechatDraft(values);
        if (!state || state.revision !== revision) return { ok: false, conflict: true, state };
        put('wechat-draft-state', { version: 1, revision: identifier(), phase: 'clear', title: '' });
        return { ok: true, state: null };
      }); } catch (error) { return failed(error); }
    }

    async function readDocument() {
      try { await initialize('document'); return await transact('readonly', readSaved); }
      catch { return { document: { ...fallback }, revision: null, found: false,
        issue: '无法读取本地存储，本页内容仍可编辑；请及时复制备份' }; }
    }
    async function readDrafts() {
      try { await initialize('drafts'); return await transact('readonly', readHistory); }
      catch (error) { return { drafts: [], unreadable: true, issue: storageError(error) }; }
    }
    async function saveDocument(value, options = {}) {
      const local = normalizeDocument(value), base = normalizeDocument(options.baseDocument);
      if (!local || !base) return { ok: false, error: '当前文章数据无法保存，请先复制内容备份' };
      try {
        await initialize('document');
        const override = Object.hasOwn(options, 'overrideRevision');
        if (override || options.replaceAll) {
          const saved = await transact('readonly', readSaved);
          const expected = override ? options.overrideRevision : options.baseRevision;
          if (expected !== saved.revision) return { ok: false, conflict: true, ...saved,
            error: '另一页面已修改文章，本页内容未覆盖；请选择如何保留' };
          await initialize('drafts');
        }
        return await transact('readwrite', (values, put) => {
          const record = documentRecord(values), saved = readSaved(values);
          const conflict = () => ({ ok: false, conflict: true, ...saved,
            error: '另一页面已修改文章，本页内容未覆盖；请选择如何保留' });
          if (override && options.overrideRevision !== saved.revision) return conflict();
          if (!override && options.replaceAll && options.baseRevision !== saved.revision) return conflict();
          if (!override && !record && metadata(values, 'document').everSaved && options.baseRevision !== null) return conflict();
          const previous = parseDocument(record);
          if (!override && record && !previous && options.baseRevision !== saved.revision) return conflict();
          const merged = mergeDocuments(base, local, previous || base, { overwrite: override,
            replaceAll: options.replaceAll, changedGroups: options.changedGroups });
          if (!merged.ok) return conflict();
          if (record && (!previous || options.preserveCurrent)) preserve(values, put, 'document', record.raw);
          if ((override || options.replaceAll) && previous && JSON.stringify(previous) !== JSON.stringify(merged.document)) {
            appendDraft(values, put, previous, '替换前的已保存版本', record.raw);
          }
          let original = {};
          try { original = record ? JSON.parse(record.raw) : {}; } catch { /* Original bytes are in recovery. */ }
          const raw = JSON.stringify({ ...original, ...merged.document });
          const revision = record?.raw === raw ? record.revision : identifier();
          put('document', { revision, raw });
          put('document-meta', { version: 1, everSaved: true });
          return { ok: true, document: merged.document, revision };
        });
      } catch (error) { return failed(error); }
    }
    async function saveDraft(value, title) {
      const document = normalizeDocument(value);
      if (!document) return { ok: false, error: '当前文章数据无法保存，请先复制内容备份' };
      try { await initialize('drafts'); return await transact('readwrite', (values, put) => appendDraft(values, put, document, title)); }
      catch (error) { return failed(error); }
    }
    async function deleteDraft(id, expectedSnapshot) {
      if (typeof id !== 'string' || typeof expectedSnapshot !== 'string') return failed(dataError());
      try {
        // Do not initialize/migrate here: every refusal must perform zero puts.
        return await transact('readwrite', (values, put) => {
          if (!metadata(values, 'drafts')) return { ok: false, blocked: true,
            error: '请先重新打开草稿箱完成读取，再选择删除；原始记录未更改' };
          const loaded = readHistory(values), target = draftDeletionTarget(loaded, id);
          if (!target.ok) return target;
          if (target.snapshot !== expectedSnapshot) return { ok: false, blocked: true, conflict: true,
            error: '这份草稿在确认期间已变化，未删除；请刷新草稿箱后重选' };
          put('drafts', JSON.stringify(loaded.items.filter(item => item.id !== id)));
          return { ok: true };
        });
      } catch (error) { return failed(error); }
    }
    async function exportData() {
      try {
        const raw = legacy.exportData();
        if (!raw.ok) return raw;
        // Export is read-only: even a full or unrecognized store must remain
        // available for manual recovery without first repairing/migrating it.
        const records = await transact('readonly', values => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)));
        return { ok: true, data: { ...raw.data, version: 2, records } };
      } catch (error) { return failed(error); }
    }
    return { readDocument, readDrafts, saveDocument, saveDraft, deleteDraft, exportData,
      readWechatDraft, claimWechatDraft, completeWechatDraft, releaseWechatDraft };
  }
  return { create, createShared, mergeDocuments, normalizeDocument, normalizeDraft, draftDeletionTarget };
});
