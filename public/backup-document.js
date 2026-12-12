(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./local-store.js'));
  else root.MoliBackupDocument = factory(root.MoliLocalStore);
})(globalThis, function buildBackupDocument(Store) {
  'use strict';
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const has = (value, key) => object(value) && Object.hasOwn(value, key);
  function parseRaw(raw) {
    if (typeof raw !== 'string') throw new Error('备份中的文章记录无效，请保留原文件核对');
    try { return JSON.parse(raw); }
    catch { throw new Error('备份中的文章记录无法解析，请保留原文件核对'); }
  }
  function read(text) {
    let backup;
    try { backup = JSON.parse(text); }
    catch { throw new Error('备份不是有效的 JSON 文件'); }
    if (!object(backup) || backup.format !== 'moli-local-backup') throw new Error('请选择墨流导出的本地备份文件');
    if (backup.version !== 1 && backup.version !== 2) throw new Error('不支持此备份版本，请使用对应版本的墨流打开');
    let value;
    // The page snapshot can include unsaved input. Never silently fall back
    // from a damaged selected snapshot to an older saved article.
    if (has(backup, 'currentPage')) value = backup.currentPage;
    else if (has(backup.records, 'document')) value = parseRaw(backup.records.document?.raw);
    else if (has(backup.values, 'moli-document')) value = parseRaw(backup.values['moli-document']);
    else if (has(backup.values, 'moli-current')) {
      const values = backup.values;
      if (typeof values['moli-current'] !== 'string') throw new Error('备份中的旧文章记录无效');
      value = { version: 1, mode: 'write', markdown: values['moli-current'],
        theme: values['moli-theme'], author: values['moli-author'] };
    } else throw new Error('备份中没有可导入的当前文章；原文件中的其他记录仍可保留供人工恢复');
    const document = Store.normalizeDocument(value);
    if (!document) throw new Error('备份中的当前文章无效，未改用较早版本');
    return document;
  }
  return Object.freeze({ read });
});
