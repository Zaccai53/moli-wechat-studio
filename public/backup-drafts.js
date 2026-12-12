(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./local-store.js'), require('./backup-document.js'), require('../extension/lib/inline-markdown.js'));
  else root.MoliBackupDrafts = factory(root.MoliLocalStore, root.MoliBackupDocument, root.MoliInlineMarkdown);
})(globalThis, function buildBackupDrafts(Store, Backup, Markdown) {
  'use strict';
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const has = (value, key) => object(value) && Object.hasOwn(value, key);
  function titleOf(document) { return document.mode === 'repost' && document.importedHtml ? document.importedMeta?.title || '转载文章' : Markdown.documentTitle(document.markdown) || '未命名文章'; }
  function inspect(text) {
    let backup;
    try { backup = JSON.parse(text); } catch { throw Error('备份不是有效的 JSON 文件'); }
    if (!object(backup) || backup.format !== 'moli-local-backup') throw Error('请选择墨流导出的本地备份文件');
    if (![1, 2].includes(backup.version)) throw Error('不支持此备份版本，请使用对应版本的墨流打开');
    const entries = [], issues = [];
    try { const document = Backup.read(text); entries.push({ key: 'current', kind: '当前文章', title: titleOf(document), savedAt: '', document }); }
    catch (error) { entries.push({ key: 'current', kind: '当前文章', title: '当前文章不可读取', error: error.message }); }
    let raw;
    if (has(backup.records, 'drafts')) raw = backup.records.drafts;
    else if (has(backup.records, 'drafts-meta')) {
      const meta = backup.records['drafts-meta'];
      if (!object(meta) || meta.version !== 1 || typeof meta.everSaved !== 'boolean') issues.push('草稿历史状态无效，未改用较早的旧记录。');
      // A native history marker is authoritative even after records were removed.
    } else if (has(backup.values, 'moli-drafts')) raw = backup.values['moli-drafts'];
    if (raw !== undefined) {
      let drafts;
      try { if (typeof raw !== 'string') throw Error(); drafts = JSON.parse(raw); if (!Array.isArray(drafts)) throw Error(); }
      catch { drafts = undefined; issues.push('备份中的草稿历史无法解析，未改用其他旧记录；原文件请保留。'); }
      if (drafts?.length > 20) issues.push('备份含超过20份历史草稿，未加载历史；请保留原文件人工核对。');
      else drafts?.forEach((value, index) => {
        const draft = Store.normalizeDraft(value, index);
        entries.push(draft ? { key: `history-${index}`, kind: '历史草稿', title: draft.title, savedAt: draft.savedAt, document: draft.document }
          : { key: `history-${index}`, kind: '历史草稿', title: `第${index + 1}份草稿不可读取`, error: '这份草稿不符合原有文章校验，不能导入。' });
      });
    }
    return { entries, issues };
  }
  function create({ button, input, dialog, select, filename, summary, source, details, notice, status, confirm, available, readFile, saveDraft, sanitize, busyChanged, saved, failed }) {
    let ticket = 0, entries = [], saving = false, active = false;
    const doc = dialog.ownerDocument;
    const setBusy = value => { active = value; busyChanged(value); button.disabled = value; input.disabled = value; };
    function clearPreview() { summary.textContent = ''; source.value = ''; details.textContent = ''; confirm.disabled = true; }
    function chosen() {
      const entry = entries.find(value => value.key === select.value);
      clearPreview(); status.textContent = '';
      if (!entry?.document) return;
      summary.textContent = `${entry.kind}：${entry.title}${entry.savedAt ? ` · ${new Date(entry.savedAt).toLocaleString('zh-CN')}` : ''}`;
      const value = entry.document;
      const repostBody = value.mode === 'repost' && Boolean(value.importedHtml);
      source.value = repostBody ? value.importedHtml : value.markdown;
      details.textContent = `文章标题：${titleOf(value)}\n模式：${repostBody ? '转载HTML源稿' : value.mode === 'repost' ? '转载尚无HTML，当前正文为Markdown' : 'Markdown创作'}\n作者：${value.author || '未署名'}\n摘要：${value.digest || '无'}\n风格：${value.theme}／${value.rhythm}／${value.fontSize}px／${value.contentWidth}%\n编者按（${value.position === 'bottom' ? '文末' : '文首'}）：${value.insertContent || '无'}\n来源：${value.importedMeta?.sourceUrl || '无'}\n原作者：${value.importedMeta?.author || '无'}\n原摘要：${value.importedMeta?.digest || '无'}`;
      confirm.disabled = saving;
    }
    function close() { dialog.close(); }
    dialog.addEventListener('close', () => {
      if (dialog.open) return; // Ignore a queued close event after a newer open.
      ticket += 1; entries = []; select.replaceChildren(); clearPreview();
      if (!saving) setBusy(false);
    });
    select.addEventListener('change', chosen);
    button.addEventListener('click', () => { if (available() && !active) input.click(); });
    input.addEventListener('change', async () => {
      const file = input.files?.[0]; input.value = '';
      if (!file || !available() || active) return;
      const current = ++ticket; if (filename) filename.textContent = file.name; setBusy(true); entries = []; clearPreview(); select.replaceChildren();
      status.textContent = '正在读取备份，只预览，不写入草稿…'; notice.textContent = ''; dialog.showModal();
      try {
        const result = inspect(await readFile(file));
        if (current !== ticket || !dialog.open) return;
        entries = result.entries; notice.textContent = result.issues.join('\n');
        const placeholder = doc.createElement('option'); placeholder.value = ''; placeholder.textContent = '请选择一份文章核对'; select.append(placeholder);
        for (const entry of entries) {
          const option = doc.createElement('option'); option.value = entry.key;
          option.textContent = `${entry.kind}：${entry.title}${entry.savedAt ? ` · ${new Date(entry.savedAt).toLocaleString('zh-CN')}` : ''}${entry.error ? '（不可导入）' : ''}`;
          option.disabled = Boolean(entry.error); select.append(option);
        }
        const invalid = entries.filter(entry => entry.error);
        notice.textContent = [notice.textContent, ...invalid.map(entry => `${entry.kind}：${entry.error}`)].filter(Boolean).join('\n');
        select.value = ''; status.textContent = `找到${entries.filter(entry => entry.kind === '历史草稿').length}份历史草稿。选择一份并核对完整源稿；确认后仅加入本地草稿，本页不替换。`; select.focus();
      } catch (error) { if (current === ticket && dialog.open) status.textContent = error.message || '备份读取失败，请保留原文件重试'; }
    });
    confirm.addEventListener('click', async () => {
      const entry = entries.find(value => value.key === select.value);
      if (saving || !dialog.open || !entry?.document) return;
      // Freeze the selected complete document before any asynchronous save.
      const document = Store.normalizeDocument(entry.document), title = `备份：${entry.title}`;
      saving = true; confirm.disabled = true; select.disabled = true; status.textContent = '正在保存所选文章…';
      try {
        if (document.importedHtml) document.importedHtml = sanitize(document.importedHtml, document.importedMeta?.sourceUrl);
        const result = await saveDraft(document, title);
        if (!result.ok) throw Error(result.error || '所选文章未能保存，请保留文件重试');
        close(); await saved();
      } catch (error) { if (dialog.open) status.textContent = error.message || '保存失败，原文件和本页保留，可重试'; failed(error); }
      finally { saving = false; select.disabled = false; if (dialog.open) confirm.disabled = !entries.find(value => value.key === select.value)?.document; else setBusy(false); }
    });
    return Object.freeze({ busy: () => active });
  }
  return Object.freeze({ inspect, titleOf, create });
});
