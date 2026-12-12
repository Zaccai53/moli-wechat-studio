(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliSelectionFormat = factory();
})(globalThis, function buildSelectionFormat() {
  'use strict';
  function plan(source, start, end, kind) {
    if (!['bold', 'italic', 'code'].includes(kind)) return { error: '不支持此排版操作' };
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > source.length || start >= end) return { error: '请先在原稿中选中一段单行文字' };
    const splitPair = at => at > 0 && at < source.length && /[\uD800-\uDBFF]/.test(source[at - 1]) && /[\uDC00-\uDFFF]/.test(source[at]);
    if (splitPair(start) || splitPair(end)) return { error: '选区切开了一个字符，请重新选择完整文字' };
    let selected = source.slice(start, end);
    if (/[\r\n]/.test(selected)) return { error: '此操作只处理单行选区；多段排版请手动编辑 Markdown' };
    if (!selected.trim()) return { error: '请选中包含文字的单行内容，原稿未修改' };
    let text, offset;
    if (kind === 'code') {
      if (source[start - 1] === '`' || source[end] === '`') return { error: '选区紧邻已有反引号，请手动核对 Markdown；原稿未修改' };
      const longest = (selected.match(/`+/g) || []).reduce((length, run) => Math.max(length, run.length), 0);
      const delimiter = '`'.repeat(longest + 1);
      // CommonMark strips one surrounding space only when both are present.
      // Padding also separates literal boundary backticks from the delimiter.
      const pad = selected.startsWith('`') || selected.endsWith('`') || (selected.startsWith(' ') && selected.endsWith(' ')) ? ' ' : '';
      text = delimiter + pad + selected + pad + delimiter; offset = delimiter.length + pad.length;
    } else {
      if (/[*`]/.test(selected) || /[*`]/.test(source[start - 1] || '') || /[*`]/.test(source[end] || '')) return { error: '选区含有或紧邻星号、反引号标记，请手动核对 Markdown；原稿未修改' };
      const leading = selected.length - selected.trimStart().length, trailing = selected.length - selected.trimEnd().length;
      start += leading; end -= trailing; selected = source.slice(start, end);
      const delimiter = kind === 'bold' ? '**' : '*';
      text = delimiter + selected + delimiter; offset = delimiter.length;
    }
    return { start, end, text, value: source.slice(0, start) + text + source.slice(end), selectionStart: start + offset, selectionEnd: start + offset + selected.length };
  }
  function create({ editor, toolbar, status, available }) {
    const doc = editor.ownerDocument;
    let composing = false, editing = false;
    function refresh() {
      const ready = available() && !composing;
      toolbar.hidden = !available();
      toolbar.querySelectorAll('[data-source-format]').forEach(button => { button.disabled = !ready; });
      status.textContent = '';
    }
    toolbar.addEventListener('click', event => {
      const button = event.target.closest('[data-source-format]');
      if (!button || !toolbar.contains(button) || !available() || composing || editing) return;
      const source = editor.value, result = plan(source, editor.selectionStart, editor.selectionEnd, button.dataset.sourceFormat);
      if (result.error) { status.textContent = result.error; return; }
      editor.focus({ preventScroll: true }); editor.setSelectionRange(result.start, result.end);
      editing = true;
      try { doc.execCommand('insertText', false, result.text); } catch { /* Inspect actual value, never replace the entire source as a fallback. */ }
      finally { editing = false; }
      // Preserve one native undo transaction and notify the app only after the
      // full edit. Unsupported or partial edits never report success.
      if (editor.value !== source) editor.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
      if (editor.value === source) { status.textContent = '浏览器未完成排版，原稿保留；可手动插入 Markdown 标记'; return; }
      if (editor.value !== result.value) { status.textContent = '浏览器编辑结果与预期不同，请撤销后核对原稿'; return; }
      editor.setSelectionRange(result.selectionStart, result.selectionEnd);
      status.textContent = `已插入${({ bold: '加粗', italic: '斜体', code: '行内代码' })[button.dataset.sourceFormat]}标记；可在原稿中撤销`;
    });
    editor.addEventListener('input', event => { if (editing) event.stopImmediatePropagation(); }, true);
    editor.addEventListener('input', () => { status.textContent = ''; });
    editor.addEventListener('compositionstart', () => { composing = true; refresh(); });
    editor.addEventListener('compositionend', () => { composing = false; refresh(); });
    return Object.freeze({ refresh });
  }
  return Object.freeze({ plan, create });
});
