(function initMoliInline(global) {
  'use strict';
  const MarkdownIt = typeof module !== 'undefined' && module.exports
    ? require('./vendor/markdown-it.umd.min.js') : global.markdownit;
  const parser = new MarkdownIt('commonmark', { html: false, breaks: true, linkify: false });
  const escape = parser.utils.escapeHtml;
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

  function render(source, options = {}) {
    return parser.renderInline(String(source || ''), { ...options, links: [] });
  }

  function renderEscaped(source, options) {
    // The block renderers escape source HTML before recognizing their blocks.
    // Undo exactly that one pass; the parser escapes each output token in its
    // proper text/attribute context and keeps code spans literal.
    const entities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
    return render(String(source || '').replace(/&(amp|lt|gt|quot|#39);/g, value => entities[value]), options);
  }

  const api = Object.freeze({ render, renderEscaped });
  global.MoliInlineMarkdown = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
