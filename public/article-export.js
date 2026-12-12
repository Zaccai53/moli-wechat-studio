(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliArticleExport = factory();
})(globalThis, function buildArticleExport() {
  'use strict';
  const textProperties = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
    'letter-spacing', 'text-align', 'white-space', 'word-break', 'overflow-wrap'];
  const boxProperties = ['display', 'visibility', 'position', 'box-sizing', 'background-color', 'background-image',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border-top-width', 'border-top-style', 'border-top-color', 'border-right-width', 'border-right-style', 'border-right-color',
    'border-bottom-width', 'border-bottom-style', 'border-bottom-color', 'border-left-width', 'border-left-style', 'border-left-color',
    'border-radius', 'text-decoration-line', 'text-decoration-style', 'text-decoration-color', 'list-style-type', 'list-style-position',
    'border-collapse', 'border-spacing', 'vertical-align', 'overflow-x', 'overflow-y'];
  function apply(style, target, properties) {
    for (const property of properties) {
      const value = style.getPropertyValue(property);
      if (value) target.style.setProperty(property, value);
    }
  }
  function addDecoration(source, target, readStyle) {
    const style = readStyle(source, '::before');
    if (style.getPropertyValue('display') === 'none' || style.getPropertyValue('visibility') === 'hidden') return;
    let text;
    try { text = JSON.parse(style.getPropertyValue('content')); } catch { return; }
    if (typeof text !== 'string') return;
    const decoration = source.ownerDocument.createElement('span');
    decoration.setAttribute('data-moli-export-decoration', 'before');
    if (!text) decoration.setAttribute('aria-hidden', 'true');
    decoration.textContent = text;
    apply(style, decoration, [...textProperties, ...boxProperties, 'width', 'height', 'top', 'right', 'bottom', 'left', 'transform']);
    const position = style.getPropertyValue('position');
    if (position !== 'absolute' && position !== 'fixed') {
      // Text labels are normal flowing blocks. Their measured preview width
      // must not constrain a different clipboard/editor container.
      decoration.style.setProperty('width', 'auto');
      decoration.style.setProperty('height', 'auto');
    }
    const top = style.getPropertyValue('top'), bottom = style.getPropertyValue('bottom');
    if (position === 'absolute' && top && bottom && top !== 'auto' && bottom !== 'auto') {
      decoration.style.setProperty('height', 'auto');
    }
    // The zen heading mark is centered. Preserve that anchor when pasted into
    // a differently sized document instead of exporting its measured pixel x.
    const left = style.getPropertyValue('left'), transform = style.getPropertyValue('transform');
    if (position === 'absolute' && left.endsWith('px') && transform && transform !== 'none'
      && source.clientWidth > 0 && Math.abs(parseFloat(left) - source.clientWidth / 2) < 1) {
      decoration.style.setProperty('left', '50%');
    }
    target.insertBefore(decoration, target.firstChild);
  }
  function preserveMarker(source, target, style, readStyle) {
    if (style.getPropertyValue('display') !== 'list-item' || style.getPropertyValue('list-style-type') === 'none') return;
    const marker = readStyle(source, '::marker');
    const properties = ['color', 'font-weight', 'font-style', 'font-family', 'font-size'];
    if (!properties.some(name => marker.getPropertyValue(name) && marker.getPropertyValue(name) !== style.getPropertyValue(name))) return;
    // Native list numbering remains on the li. A normal body wrapper keeps
    // marker colors/weight from recoloring the text and nested paragraphs.
    const body = source.ownerDocument.createElement('div');
    body.setAttribute('data-moli-export-list-content', '');
    apply(style, body, textProperties);
    for (const child of [...target.childNodes]) body.appendChild(child);
    target.replaceChildren(body);
    apply(marker, target, properties);
  }
  function capture(source) {
    const view = source.ownerDocument.defaultView;
    if (!view) throw new Error('无法读取正文排版样式');
    const readStyle = (element, pseudo) => view.getComputedStyle(element, pseudo);
    const copy = source.cloneNode(true);
    copy.removeAttribute('id'); copy.removeAttribute('class'); copy.removeAttribute('style');
    const originals = [source, ...source.querySelectorAll('*')];
    const copies = [copy, ...copy.querySelectorAll('*')];
    originals.forEach((element, index) => {
      const target = copies[index], style = readStyle(element);
      apply(style, target, index === 0 ? textProperties : [...textProperties, ...boxProperties]);
      if (element.tagName === 'IMG') {
        target.style.setProperty('max-width', style.getPropertyValue('max-width') || '100%');
        if (!element.style.getPropertyValue('height')) target.style.setProperty('height', 'auto');
      }
      if (element.tagName === 'TABLE' && !element.style.getPropertyValue('width')) target.style.setProperty('width', '100%');
      if (element.tagName === 'LI') preserveMarker(element, target, style, readStyle);
      if (/^H[12]$/.test(element.tagName) || element.classList.contains('insert-note')) addDecoration(element, target, readStyle);
    });
    // Preview scrolling and its keyboard/help attributes belong to the
    // workbench. Only the cloned shell is removed, after every native table
    // and cell has retained its resolved styles and semantic attributes.
    for (const element of copies) {
      if (element.getAttribute('data-moli-table-preview') === 'scroll') element.replaceWith(...element.childNodes);
    }
    copy.style.setProperty('max-width', '100%');
    return { element: copy, html: copy.outerHTML };
  }
  function captureDocument({ metadata, content, title, contentWidth = 100 }) {
    if (!Number.isFinite(contentWidth) || contentWidth < 50 || contentWidth > 100) throw new Error('正文宽度无效');
    const snapshots = [metadata, content].map(source => {
      const snapshot = capture(source);
      apply(source.ownerDocument.defaultView.getComputedStyle(source), snapshot.element, boxProperties);
      return snapshot.element;
    });
    snapshots[1].style.setProperty('width', `${contentWidth}%`);
    snapshots[1].style.setProperty('margin-left', 'auto');
    snapshots[1].style.setProperty('margin-right', 'auto');
    const escape = value => String(value).replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
    const html = `<!doctype html>\n<html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(title)}</title>
<style>html{color-scheme:light;background:#eef2f3}body{margin:0;padding:24px 0}main{box-sizing:border-box;width:100%;max-width:680px;margin:0 auto;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}a{overflow-wrap:anywhere}@media print{html,body{background:#fff}body{padding:0}main{max-width:none}}</style>
</head><body><main>${snapshots.map(element => element.outerHTML).join('')}</main></body></html>\n`;
    const encoder = new TextEncoder(), bytes = encoder.encode(html);
    if (html.includes('\u0000') || new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(bytes) !== html) {
      throw new Error('文章含无效 Unicode 字符，请保留本页内容');
    }
    const portable = String(title).replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g, '_').trim();
    let label = '';
    for (const character of portable) {
      const candidate = label + character;
      if (encoder.encode(candidate).length > 180 || encoder.encode(candidate.normalize('NFD')).length > 180) break;
      label = candidate;
    }
    label = label.replace(/[. ]+$/, '') || '未命名文章';
    return { bytes, filename: `墨流-${label}.html` };
  }
  return Object.freeze({ capture, captureDocument });
});
