(function initMoliArticleHtml(root) {
  'use strict';

  const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
  const ALLOWED_TAGS = new Set(('a b blockquote br caption code col colgroup dd del div dl dt em figcaption figure '
    + 'h1 h2 h3 h4 h5 h6 hr i img li ol p pre s section small span strong sub sup '
    + 'table tbody td tfoot th thead tr u ul').split(' '));
  const DROP_CONTENT = new Set(('base button embed form head iframe input link math meta noscript object '
    + 'script select style svg template textarea title video audio '
    + 'mp-common-profile mp-video mpvoice wx-open-launch-weapp').split(' '));
  const VOID_TAGS = new Set(['br', 'hr', 'img', 'col']);
  const STYLE_PROPERTIES = new Set(('color background-color font-family font-size font-weight font-style '
    + 'font-variant line-height letter-spacing word-spacing text-align text-indent text-decoration '
    + 'text-decoration-color text-transform white-space word-break overflow-wrap vertical-align '
    + 'margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right '
    + 'padding-bottom padding-left border border-top border-right border-bottom border-left '
    + 'border-color border-top-color border-right-color border-bottom-color border-left-color '
    + 'border-width border-top-width border-right-width border-bottom-width border-left-width '
    + 'border-style border-top-style border-right-style border-bottom-style border-left-style '
    + 'border-radius border-collapse border-spacing width min-width max-width height min-height '
    + 'max-height box-sizing display list-style-type').split(' '));

  function escapeText(value) {
    return String(value ?? '').replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]);
  }

  function escapeAttribute(value) {
    return escapeText(value).replace(/"/g, '&quot;');
  }

  function attributes(node) {
    const values = Array.isArray(node.attrs) ? node.attrs : Array.from(node.attributes || []);
    return new Map(values.filter(attribute => !attribute.namespace && !attribute.namespaceURI && !attribute.prefix)
      .map(attribute => [attribute.name.toLowerCase(), attribute.value]));
  }

  function safeUrl(value, baseUrl) {
    if (!value || /[\u0000-\u001f\u007f]/.test(value)) return '';
    try {
      const url = baseUrl ? new URL(String(value).trim(), baseUrl) : new URL(String(value).trim());
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
      return url.href;
    } catch {
      return '';
    }
  }

  function sanitizeStyle(value) {
    const declarations = new Map();
    for (const declaration of String(value || '').split(';')) {
      const separator = declaration.indexOf(':');
      if (separator === -1) continue;
      let property = declaration.slice(0, separator).trim().toLowerCase();
      const cssValue = declaration.slice(separator + 1).trim().replace(/\s*!important\s*$/i, '');
      // The only accepted background shorthand is a plain color. Other
      // properties cannot load resources or place content over the editor.
      if (property === 'background') {
        if (!/^(?:#[a-f\d]{3,8}|[a-z]+|(?:rgb|hsl)a?\([\d\s.,%+-]+\))$/i.test(cssValue)) continue;
        property = 'background-color';
      }
      if (!STYLE_PROPERTIES.has(property) || !cssValue || cssValue.length > 256) continue;
      if (/[\u0000-\u001f\u007f\\{}<>:;!\/*]/.test(cssValue)
        || /url|expression|@|var\s*\(/i.test(cssValue)) continue;
      declarations.set(property, cssValue);
    }
    return [...declarations].map(([property, cssValue]) => `${property}:${cssValue}`).join(';');
  }

  function integerAttribute(value, minimum, maximum) {
    const text = String(value ?? '');
    if (!/^-?\d{1,6}$/.test(text)) return '';
    const number = Number(text);
    return number >= minimum && number <= maximum ? String(number) : '';
  }

  function sanitizeContent(container, { baseUrl, requireContent = false } = {}) {
    let nodes = 0;
    let hasContent = false;
    function serializeText(value) {
      if (String(value ?? '').replace(/[\s\u200B-\u200D\uFEFF]/g, '')) hasContent = true;
      return escapeText(value);
    }
    function serialize(node, depth) {
      nodes += 1;
      if (depth > 120 || nodes > 50000) throw new Error('原文结构过于复杂，已停止导入，请精简后重试');
      if (node.nodeType === 3 || node.nodeName === '#text') return serializeText(node.nodeValue ?? node.value);
      const tag = String(node.tagName || '').toLowerCase();
      const namespace = node.namespaceURI || node.namespace;
      if ((namespace && namespace !== HTML_NAMESPACE) || DROP_CONTENT.has(tag)) return '';
      const children = () => Array.from(node.childNodes || []).map(child => serialize(child, depth + 1)).join('');
      if (!ALLOWED_TAGS.has(tag)) return tag ? children() : '';

      const source = attributes(node);
      const kept = new Map();
      if (source.get('title')) kept.set('title', source.get('title'));
      let style = sanitizeStyle(source.get('style'));
      if (tag === 'img') {
        const imageUrl = ['data-src', 'data-original', 'src'].map(name => safeUrl(source.get(name), baseUrl)).find(Boolean);
        if (!imageUrl) return serializeText(source.get('alt') || '');
        hasContent = true;
        kept.set('src', imageUrl);
        if (source.has('alt')) kept.set('alt', source.get('alt'));
        style = sanitizeStyle(`${style};max-width:100%;height:auto`);
        for (const name of ['width', 'height']) {
          const value = integerAttribute(source.get(name), 1, 10000);
          if (value) kept.set(name, value);
        }
      }
      if (tag === 'a') {
        const href = safeUrl(source.get('href'), baseUrl);
        if (href) {
          kept.set('href', href);
          kept.set('target', '_blank');
          kept.set('rel', 'noopener noreferrer');
        }
      }
      if (tag === 'td' || tag === 'th') {
        for (const name of ['colspan', 'rowspan']) {
          // Zero rowspan means the rest of this row group, not an invalid
          // span. Dropping it changes which columns subsequent cells occupy.
          const value = integerAttribute(source.get(name), name === 'rowspan' ? 0 : 1, 100);
          if (value) kept.set(name, value);
        }
      }
      if (tag === 'col' || tag === 'colgroup') {
        const span = integerAttribute(source.get('span'), 1, 100);
        if (span) kept.set('span', span);
      }
      if (tag === 'ol') {
        const start = integerAttribute(source.get('start'), -10000, 10000);
        if (start) kept.set('start', start);
        if (['1', 'a', 'A', 'i', 'I'].includes(source.get('type'))) kept.set('type', source.get('type'));
        // HTML boolean attributes are true whenever present, even "false".
        if (source.has('reversed')) kept.set('reversed', '');
      }
      if (tag === 'li') {
        const value = integerAttribute(source.get('value'), -10000, 10000);
        if (value) kept.set('value', value);
      }
      if (style) kept.set('style', style);
      const serializedAttributes = [...kept].map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join('');
      return `<${tag}${serializedAttributes}>${VOID_TAGS.has(tag) ? '' : `${children()}</${tag}>`}`;
    }
    const html = Array.from(container.childNodes || []).map(node => serialize(node, 0)).join('');
    if (requireContent && !hasContent) {
      const error = new Error('原文没有可导入的文字或图片，可能仅包含不支持的组件');
      error.status = 422;
      throw error;
    }
    return html;
  }

  // Read inert source text for a model without rendering or loading resources.
  // These are HTML block boundaries, not a guess at CSS visibility/layout.
  function articleText(container) {
    const blocks = new Set(('address article aside blockquote caption dd details dialog div dl dt '
      + 'fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main nav '
      + 'ol p pre section summary table tbody tfoot thead tr ul').split(' '));
    const excluded = new Set(['script', 'style', 'noscript']);
    const pieces = [];
    const text = value => { if (value) pieces.push({ value, boundary: false }); };
    const boundary = () => {
      if (!pieces.at(-1)?.value.endsWith('\n')) pieces.push({ value: '\n', boundary: true });
    };
    // An explicit stack also handles deeply nested but otherwise small HTML.
    const stack = Array.from(container?.childNodes || []).reverse().map(node => ({ node }));
    while (stack.length) {
      const event = stack.pop();
      if (event.boundary) { boundary(); continue; }
      if (event.separator) { text('\t'); continue; }
      const node = event.node;
      if (node.nodeType === 3 || node.nodeName === '#text') { text(node.nodeValue ?? node.value ?? ''); continue; }
      const tag = String(node.tagName || '').toLowerCase();
      if (excluded.has(tag)) continue;
      if (tag === 'br') { text('\n'); continue; }
      if (blocks.has(tag)) { boundary(); stack.push({ boundary: true }); }
      const children = Array.from(node.childNodes || []), events = [];
      let cells = 0;
      for (const child of children) {
        if (tag === 'tr' && ['td', 'th'].includes(String(child.tagName || '').toLowerCase())) {
          if (cells++) events.push({ separator: true });
        }
        events.push({ node: child });
      }
      for (let index = events.length - 1; index >= 0; index -= 1) stack.push(events[index]);
    }
    // Remove only our artificial outer boundaries, never original text/PRE whitespace.
    if (pieces[0]?.boundary) pieces.shift();
    if (pieces.at(-1)?.boundary) pieces.pop();
    return pieces.map(piece => piece.value).join('');
  }

  function parseInertHtml(html) {
    // Template descendants stay inert, including images and iframes, while
    // inspecting the original document before unsafe content is removed.
    const template = root.document.createElement('template');
    template.innerHTML = String(html || '');
    return template.content;
  }

  function sanitizeHtml(html, options) {
    return sanitizeContent(parseInertHtml(html), options);
  }

  const api = { sanitizeContent, sanitizeStyle, safeUrl, articleText, parseInertHtml, sanitizeHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MoliArticleHtml = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
