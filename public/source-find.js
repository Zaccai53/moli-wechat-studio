(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliSourceFind = factory();
})(globalThis, function buildSourceFind() {
  'use strict';
  function matches(source, query) {
    if (!query) return [];
    const positions = [];
    for (let from = 0, at; (at = source.indexOf(query, from)) !== -1; from = at + query.length) positions.push(at);
    return positions;
  }
  function replaceAll(source, query, replacement) {
    const positions = matches(source, query);
    if (!positions.length) return null;
    const start = positions[0], end = positions.at(-1) + query.length;
    let from = start, text = '';
    for (const at of positions) { text += source.slice(from, at) + replacement; from = at + query.length; }
    return { start, end, text, count: positions.length, value: source.slice(0, start) + text + source.slice(end) };
  }
  // A short-lived mirror accounts for wrapped lines without touching the source
  // or relying on a browser-specific selection scrolling side effect.
  function reveal(editor, start, end) {
    const doc = editor.ownerDocument, style = doc.defaultView.getComputedStyle(editor), mirror = doc.createElement('div');
    for (const name of ['box-sizing','width','border-top-width','border-right-width','border-bottom-width','border-left-width',
      'padding-top','padding-right','padding-bottom','padding-left','font-family','font-size','font-weight','font-style',
      'line-height','letter-spacing','word-spacing','text-indent','text-transform','tab-size','white-space','overflow-wrap','word-break','direction']) {
      mirror.style.setProperty(name, style.getPropertyValue(name));
    }
    mirror.style.cssText += ';position:fixed;visibility:hidden;pointer-events:none;top:0;left:-100000px;height:auto;overflow:visible;border-style:solid;';
    // The text area has a vertical scrollbar; its layout width excludes it.
    mirror.style.width = `${editor.clientWidth}px`; mirror.style.boxSizing = 'border-box'; mirror.style.borderWidth = '0';
    const marker = doc.createElement('span'); marker.textContent = editor.value.slice(start, end) || '\u200b';
    mirror.append(doc.createTextNode(editor.value.slice(0, start)), marker, doc.createTextNode(editor.value.slice(end)));
    doc.body.append(mirror);
    try { editor.scrollTop = Math.max(0, marker.offsetTop - editor.clientHeight / 2); }
    finally { mirror.remove(); }
  }
  function create({ editor, button, panel, query, replacement, previous, next, replace, all, close, status, available, writeMode }) {
    const doc = editor.ownerDocument;
    let composing = false, commandInProgress = false;
    const selectedIndex = positions => positions.findIndex(at => editor.selectionStart === at && editor.selectionEnd === at + query.value.length);
    function refresh() {
      if (!writeMode()) { panel.hidden = true; button.setAttribute('aria-expanded', 'false'); return; }
      const positions = matches(editor.value, query.value), selected = selectedIndex(positions), ready = available() && !composing;
      previous.disabled = next.disabled = !ready || !positions.length;
      replace.disabled = !ready || selected < 0;
      all.disabled = !ready || !positions.length;
      all.textContent = `全部替换（${positions.length}处）`;
      status.textContent = !query.value ? '输入要查找的原稿文字' : !positions.length ? '没有找到匹配文字'
        : selected < 0 ? `共 ${positions.length} 处，选择上一处或下一处核对` : `第 ${selected + 1} 处，共 ${positions.length} 处`;
    }
    function show() {
      if (!available() || !writeMode()) return;
      const selection = editor.value.slice(editor.selectionStart, editor.selectionEnd);
      if (selection && !/[\r\n]/.test(selection)) query.value = selection;
      panel.hidden = false; button.setAttribute('aria-expanded', 'true'); refresh(); query.focus(); query.select();
    }
    function hide() { panel.hidden = true; button.setAttribute('aria-expanded', 'false'); editor.focus({ preventScroll: true }); }
    function select(start, end) { editor.focus({ preventScroll: true }); editor.setSelectionRange(start, end); reveal(editor, start, end); refresh(); }
    function find(backwards = false) {
      if (!available() || composing) return;
      const positions = matches(editor.value, query.value); if (!positions.length) { refresh(); return; }
      const at = backwards ? positions.filter(at => at < editor.selectionStart).at(-1) ?? positions.at(-1)
        : positions.find(at => at >= editor.selectionEnd) ?? positions[0];
      select(at, at + query.value.length);
    }
    function edit(every = false) {
      if (!available() || composing || commandInProgress || !writeMode()) return;
      const source = editor.value, positions = matches(source, query.value), index = selectedIndex(positions);
      if (!query.value || !positions.length || (!every && index < 0)) { refresh(); return; }
      if (query.value === replacement.value) { status.textContent = '替换文字与查找文字相同，未修改'; return; }
      const plan = every ? replaceAll(source, query.value, replacement.value) : {
        start: positions[index], end: positions[index] + query.value.length, text: replacement.value, count: 1,
        value: source.slice(0, positions[index]) + replacement.value + source.slice(positions[index] + query.value.length)
      };
      editor.focus({ preventScroll: true }); editor.setSelectionRange(plan.start, plan.end);
      commandInProgress = true;
      try { doc.execCommand(plan.text ? 'insertText' : 'delete', false, plan.text || null); } catch { /* Report from the actual editor value below. */ }
      finally { commandInProgress = false; }
      if (editor.value !== source) editor.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
      if (editor.value === source) { refresh(); status.textContent = '浏览器未完成替换，原稿保留；可手动修改'; return; }
      if (editor.value !== plan.value) { refresh(); status.textContent = '浏览器编辑结果与预期不同，请撤销后核对原稿'; return; }
      editor.setSelectionRange(plan.start, plan.start + plan.text.length); reveal(editor, plan.start, plan.start + plan.text.length);
      refresh(); status.textContent = `已替换 ${plan.count} 处；可在原稿中撤销`;
    }
    button.addEventListener('click', () => panel.hidden ? show() : hide()); close.addEventListener('click', hide);
    query.addEventListener('input', refresh); replacement.addEventListener('input', refresh);
    // Chromium may emit several input events for one multiline insertText.
    // Keep its single undo transaction, then notify the application once with
    // the complete final value rather than saving intermediate paragraphs.
    editor.addEventListener('input', event => { if (commandInProgress) event.stopImmediatePropagation(); }, true);
    editor.addEventListener('input', refresh);
    for (const name of ['select','click','keyup']) editor.addEventListener(name, refresh);
    previous.addEventListener('click', () => find(true)); next.addEventListener('click', () => find());
    replace.addEventListener('click', () => edit()); all.addEventListener('click', () => edit(true));
    for (const node of [editor, panel]) {
      node.addEventListener('compositionstart', () => { composing = true; refresh(); });
      node.addEventListener('compositionend', () => { composing = false; refresh(); });
      node.addEventListener('keydown', event => {
        if (event.isComposing || composing) return;
        if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); hide(); }
        else if (node === editor && available() && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') { event.preventDefault(); show(); }
        else if (node === panel && event.key === 'Enter' && (event.target === query || event.target === replacement)) { event.preventDefault(); find(event.shiftKey); }
      });
    }
    return Object.freeze({ refresh });
  }
  return Object.freeze({ matches, replaceAll, create });
});
