(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliSettingsLoadTests = factory();
})(globalThis, function buildSettingsLoadTests() {
  const names = ['untouched defaults', 'edited text fields', 'explicit empty text', 'checkbox and radio choices',
    'wait before first write', 'failed initial read', 'write failure and retry', 'cleared image with defaults', 'changed image with defaults'];
  const $ = selector => document.querySelector(selector);
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
  const input = (id, value) => { $(`#${id}`).value = value; $(`#${id}`).dispatchEvent(new Event('input', { bubbles: true })); };
  const change = selector => $(selector).dispatchEvent(new Event('change', { bubbles: true }));
  const drain = async () => { await Promise.resolve(); await new Promise(resolve => requestAnimationFrame(resolve)); };
  async function until(predicate) {
    const deadline = Date.now() + 3000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('settings save did not settle');
      await new Promise(resolve => setTimeout(resolve, 15));
    }
  }
  const defaults = () => ({ titleMode: 'custom', customTitle: '默认标题', noteTitle: '默认荐语标题',
    note: '默认荐语正文', insertBody: false, bodyNote: '默认增补正文', nativePosition: 'bottom',
    tailImage: { name: 'saved.png', type: 'image/png', dataUrl: 'data:image/png;base64,c3ludGhldGlj' } });

  async function run(name) {
    assert(names.includes(name), `unknown settings case ${name}`);
    const saved = defaults();
    const before = collectSettings();
    if (name === 'edited text fields') {
      input('customTitle', '刚输入的新标题'); input('noteTitle', '刚输入的荐语标题');
      input('note', '刚输入的荐语正文'); input('bodyNote', '刚输入的增补正文');
    }
    if (name === 'explicit empty text') { input('note', '临时输入'); input('note', ''); }
    if (name === 'checkbox and radio choices') {
      $('#insertBody').checked = false; change('#insertBody');
      $('#insertBody').checked = true; change('#insertBody');
      $('input[name="titleMode"][value="custom"]').checked = true; change('input[name="titleMode"][value="custom"]');
      $('input[name="titleMode"][value="prefix"]').checked = true; change('input[name="titleMode"][value="prefix"]');
      $('input[name="nativePosition"][value="bottom"]').checked = true; change('input[name="nativePosition"][value="bottom"]');
      $('input[name="nativePosition"][value="top"]').checked = true; change('input[name="nativePosition"][value="top"]');
    }
    if (name === 'cleared image with defaults') $('#clearTailImage').click();
    if (name === 'changed image with defaults') {
      window.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,bmV3'; this.onload(); } };
      const file = new File(['synthetic'], 'new.png', { type: 'image/png' });
      Object.defineProperty($('#tailImageInput'), 'files', { configurable: true, value: [file] });
      $('#tailImageInput').dispatchEvent(new Event('change', { bubbles: true })); await drain();
    }
    if (name === 'wait before first write') {
      input('note', '读取期间的新荐语');
      // Wait beyond the production debounce to verify the absence of a write.
      await new Promise(resolve => setTimeout(resolve, 230));
      assert(moliSavedSettings.length === 0, 'defaults were written before the initial read completed');
      assert($('#status').textContent.includes('暂未保存'), 'waiting for the initial read was not explained');
    }
    if (name === 'failed initial read') {
      input('note', '读取失败也保留的新输入'); moliRejectSettings(new Error('synthetic read failure')); await drain();
      await new Promise(resolve => setTimeout(resolve, 230));
      assert(moliSavedSettings.length === 0, 'a failed read still overwrote the unread stored defaults');
      assert($('#note').value === '读取失败也保留的新输入', 'input disappeared after read failure');
      assert($('#status').textContent.includes('读取失败'), 'read failure was not explained');
      assert($('#editorBadge').textContent === '编辑器已连接', 'storage failure was reported as an editor connection failure');
    } else {
      moliReleaseSettings({ moliSettings: saved }); await drain();
      const actual = collectSettings();
      const expected = { ...saved };
      if (name === 'edited text fields') Object.assign(expected, { customTitle: '刚输入的新标题', noteTitle: '刚输入的荐语标题',
        note: '刚输入的荐语正文', bodyNote: '刚输入的增补正文' });
      if (name === 'explicit empty text') expected.note = '';
      if (name === 'checkbox and radio choices') Object.assign(expected, { insertBody: true, titleMode: 'prefix', nativePosition: 'top' });
      if (name === 'wait before first write') expected.note = '读取期间的新荐语';
      if (name === 'cleared image with defaults') expected.tailImage = null;
      if (name === 'changed image with defaults') expected.tailImage = { name: 'new.png', type: 'image/png', dataUrl: 'data:image/png;base64,bmV3' };
      assert(canonical(actual) === canonical(expected), 'late settings replaced newer input or omitted untouched defaults');
      if (name === 'untouched defaults') assert(moliSavedSettings.length === 0, 'loading alone rewrote defaults');
      if (name === 'write failure and retry') {
        moliFailSettingWrites = true; input('note', '暂时不能保存的新输入');
        await persistSettings();
        assert($('#note').value === '暂时不能保存的新输入' && $('#status').textContent.includes('保存失败'), 'write failure lost input or was hidden');
        moliFailSettingWrites = false; input('note', '重试后的新输入');
        expected.note = '重试后的新输入';
      }
      if (name !== 'untouched defaults') {
        await until(() => moliSavedSettings.length > 0);
        assert(canonical(moliSavedSettings.at(-1)) === canonical(expected), 'saved defaults lost a newer or untouched field');
      }
    }
    assert(moliImportErrors.length === 0, `uncaught settings error: ${moliImportErrors.join('; ')}`);
    return { name, passed: true, before, after: collectSettings(), writes: moliSavedSettings,
      status: $('#status').textContent, editor: $('#editorBadge').textContent };
  }
  return { names, run };
});
