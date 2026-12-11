(function initMoliInline(global) {
  'use strict';
  const MarkdownIt = typeof module !== 'undefined' && module.exports
    ? require('./vendor/markdown-it.umd.min.js') : global.markdownit;
  const parser = new MarkdownIt('commonmark', { html: false, breaks: true, linkify: false }).enable('table');
  const escape = parser.utils.escapeHtml;
  const renderToken = parser.renderer.renderToken;
  parser.renderer.renderToken = function(tokens, index, options) {
    const html = renderToken.call(this, tokens, index, options);
    // Keep the editor's prior compact serialization, without touching any
    // whitespace inside code or inline text.
    return tokens[index].block ? html.replace(/\n$/, '') : html;
  };
  const style = (env, value) => env.theme ? ` style="${escape(value)}"` : '';
  const allowed = (url, env) => /^https?:\/\//i.test(url)
    || (env.allowDataImages !== false && /^data:image\//i.test(url));

  parser.renderer.rules.code_inline = (tokens, index, _options, env) =>
    `<code${style(env, 'padding:2px 5px;border-radius:4px;color:#27434b;background:#edf3f4;font-family:SFMono-Regular,Consolas,monospace;font-size:0.86em;')}>${escape(tokens[index].content)}</code>`;
  parser.renderer.rules.strong_open = (_tokens, _index, _options, env) =>
    `<strong${style(env, `color:${env.theme?.heading};font-weight:700;background:linear-gradient(transparent 68%,${env.theme?.mark} 0);`)}>`;
  parser.renderer.rules.em_open = (_tokens, _index, _options, env) =>
    `<em${style(env, 'color:#657480;')}>`;
  parser.renderer.rules.link_open = (tokens, index, _options, env) => {
    const token = tokens[index], href = token.attrGet('href') || '';
    const valid = allowed(href, env);
    env.links.push(valid);
    if (!valid) return '';
    const title = token.attrGet('title');
    return `<a href="${escape(href)}"${title === null ? '' : ` title="${escape(title)}"`}${style(env, `color:${env.theme?.accent};text-decoration:none;border-bottom:1px solid ${env.theme?.accent};`)}>`;
  };
  parser.renderer.rules.link_close = (_tokens, _index, _options, env) => env.links.pop() ? '</a>' : '';
  parser.renderer.rules.image = (tokens, index, options, env) => {
    const token = tokens[index], src = token.attrGet('src') || '';
    const alt = parser.renderer.renderInlineAsText(token.children || [], options, env);
    if (!allowed(src, env)) return escape(alt);
    const title = token.attrGet('title');
    return `<img src="${escape(src)}" alt="${escape(alt)}"${title === null ? '' : ` title="${escape(title)}"`}${style(env, 'display:block;max-width:100%;height:auto;margin:24px auto;')} />`;
  };

  // Metadata and body rendering share one syntax tree. Code comments and
  // headings inside a quotation must never become the article title.
  const normalize = source => String(source || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const plain = tokens => (tokens || []).map(token => token.type === 'image' ? plain(token.children)
    : ['text', 'code_inline', 'html_inline'].includes(token.type) ? token.content
      : ['softbreak', 'hardbreak'].includes(token.type) ? ' ' : '').join('');
  function parseDocument(source) {
    const tokens = parser.parse(normalize(source), {});
    let title = '', titleIndex = -1;
    for (let index = 0; index < tokens.length; index += 1) {
      if (tokens[index].type !== 'heading_open' || tokens[index].tag !== 'h1' || tokens[index].level !== 0) continue;
      const value = plain(tokens[index + 1]?.children).replace(/\s+/g, ' ').trim();
      if (value) { title = value; titleIndex = index; break; }
    }
    return { tokens, title, titleIndex };
  }
  const rhythmFor = value => value === 'compact' ? { line: 1.7, paragraph: 12 }
    : value === 'airy' ? { line: 2.15, paragraph: 26 } : { line: 1.95, paragraph: 18 };
  function blockStyle(type, token, env) {
    const theme = env.theme;
    if (!theme) return '';
    const size = Math.max(14, Math.min(19, Number(env.fontSize) || 16)), rhythm = rhythmFor(env.rhythm);
    if (type === 'paragraph_open') {
      if (env.quotes.length) {
        const quote = env.quotes[env.quotes.length - 1], margin = quote.paragraphs++ ? '12px 0 0' : '0';
        return `margin:${margin};`;
      }
      return `margin:${rhythm.paragraph}px 0;text-align:justify;color:${theme.ink};font-family:${theme.bodyFont};font-size:${size}px;line-height:${rhythm.line};letter-spacing:0.025em;`;
    }
    if (type === 'heading_open') {
      if (Number(token.tag.slice(1)) > 2) return `margin:30px 0 14px;color:${theme.accent};font-family:${theme.titleFont};font-size:17px;line-height:1.55;font-weight:700;`;
      if (env.themeName === 'pulse') return `margin:38px 0 20px;padding:9px 13px;color:#fff;background:${theme.heading};font-family:${theme.titleFont};font-size:20px;line-height:1.5;font-weight:700;`;
      if (env.themeName === 'zen') return `margin:42px 0 22px;padding:0 0 13px;color:${theme.heading};text-align:center;border-bottom:1px solid ${theme.accent};font-family:${theme.titleFont};font-size:20px;line-height:1.5;font-weight:500;letter-spacing:0.1em;`;
      return `margin:38px 0 20px;padding:8px 0 8px 15px;color:${theme.heading};border-left:4px solid ${theme.accent};font-family:${theme.titleFont};font-size:20px;line-height:1.5;font-weight:700;`;
    }
    if (type === 'blockquote_open') return `margin:24px 0;padding:17px 18px;color:#50616e;background:${theme.accentSoft};border:0;border-left:3px solid ${theme.accent};font-family:${theme.bodyFont};font-size:${size - 1}px;line-height:1.85;`;
    if (['bullet_list_open', 'ordered_list_open'].includes(type)) return `margin:18px 0;padding-left:1.5em;color:${theme.ink};font-family:${theme.bodyFont};font-size:${size}px;line-height:1.85;`;
    if (type === 'list_item_open') return 'margin:7px 0;padding-left:0.25em;';
    if (type === 'hr') return `width:42px;margin:34px auto;border:0;border-top:2px solid ${theme.accent};`;
    if (type === 'table_open') return 'width:100%;margin:22px 0;border-collapse:collapse;';
    if (type === 'th_open' || type === 'td_open') {
      const base = `padding:9px 7px;text-align:left;border-bottom:1px solid #dce7e9;font-family:${theme.bodyFont};font-size:${size - 3}px;line-height:1.6;`;
      return base + (type === 'th_open' ? `color:${theme.accent};background:${theme.accentSoft};` : `color:${theme.ink};`);
    }
    return '';
  }
  for (const type of ['paragraph_open', 'heading_open', 'blockquote_open', 'bullet_list_open', 'ordered_list_open', 'list_item_open', 'hr', 'table_open', 'th_open', 'td_open']) {
    parser.renderer.rules[type] = (tokens, index, options, env, renderer) => {
      if (type === 'blockquote_open') env.quotes.push({ paragraphs: 0 });
      const token = tokens[index];
      if (!token.hidden) {
        const css = blockStyle(type, token, env);
        if (css) token.attrSet('style', css + (token.attrGet('style') || ''));
      }
      return renderer.renderToken(tokens, index, options);
    };
  }
  parser.renderer.rules.blockquote_close = (tokens, index, options, env, renderer) => {
    env.quotes.pop();return renderer.renderToken(tokens, index, options);
  };
  for (const type of ['fence', 'code_block']) {
    const original = parser.renderer.rules[type];
    parser.renderer.rules[type] = (tokens, index, options, env, renderer) => {
      const html = original(tokens, index, options, env, renderer).replace(/\n$/, '');
      if (!env.theme) return html;
      const css = 'overflow-x:auto;margin:22px 0;padding:17px;color:#d9e8ec;background:#1c2a36;border-radius:5px;font-family:SFMono-Regular,Consolas,monospace;font-size:12px;line-height:1.75;';
      return html.replace(/^<pre>/, `<pre style="${escape(css)}">`);
    };
  }
  function renderDocument(source, options = {}) {
    const result = parseDocument(source), tokens = result.tokens;
    if (result.titleIndex >= 0) tokens.splice(result.titleIndex, 3);
    return parser.renderer.render(tokens, parser.options, { ...options, links: [], quotes: [] });
  }
  const documentTitle = source => parseDocument(source).title;

  function render(source, options = {}) {
    return parser.renderInline(String(source || ''), { ...options, links: [] });
  }

  function renderEscaped(source, options) {
    // Compatibility for callers that already escaped their source HTML.
    // Undo exactly that one pass; the parser escapes each output token in its
    // proper text/attribute context and keeps code spans literal.
    const entities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
    return render(String(source || '').replace(/&(amp|lt|gt|quot|#39);/g, value => entities[value]), options);
  }

  // Preserve the existing UTF-16 length budget without splitting a valid pair.
  function truncateText(value, limit) {
    const clipped = value.slice(0, limit);
    const last = clipped.charCodeAt(clipped.length - 1), next = value.charCodeAt(clipped.length);
    return last >= 0xD800 && last <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF
      ? clipped.slice(0, -1) : clipped;
  }

  const api = Object.freeze({ render, renderEscaped, renderDocument, documentTitle, truncateText });
  global.MoliInlineMarkdown = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
