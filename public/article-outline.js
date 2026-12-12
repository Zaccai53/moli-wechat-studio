(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliArticleOutline = factory();
})(globalThis, function buildArticleOutline() {
  'use strict';
  function collect(content) {
    const view = content.ownerDocument.defaultView;
    return [...content.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(node => {
      const style = view.getComputedStyle(node);
      return node.getClientRects().length && style.display !== 'none'
        && style.visibility !== 'hidden' && style.visibility !== 'collapse';
    }).map(node => {
      const text = String(node.innerText ?? node.textContent ?? '').replace(/\s+/g, ' ').trim();
      const alt = [...node.querySelectorAll('img')].map(image => image.getAttribute('alt') || '').join(' ').trim();
      return { node, level: Number(node.tagName.slice(1)), text: text || alt || '未命名标题' };
    });
  }
  function create({ button, dialog, list, count, empty, top, notice, status, preview, content, title }) {
    let entries = [], revision = 0, shownRevision = -1;
    const document = content.ownerDocument;
    function build() {
      entries = collect(content); shownRevision = revision;
      const items = entries.map((entry, index) => {
        const item = document.createElement('li'), link = document.createElement('button');
        link.type = 'button'; link.dataset.outlineIndex = String(index);
        link.style.setProperty('--outline-depth', String(entry.level - 1));
        link.title = entry.text;
        const number = document.createElement('span'); number.className = 'outline-number';
        number.setAttribute('aria-hidden', 'true'); number.textContent = String(index + 1).padStart(2, '0');
        const label = document.createElement('span'); label.className = 'outline-label'; label.textContent = entry.text;
        const level = document.createElement('span'); level.className = 'sr-only';
        level.textContent = `，${['一', '二', '三', '四', '五', '六'][entry.level - 1]}级标题`;
        link.append(number, label, level); item.append(link); return item;
      });
      list.replaceChildren(...items); count.textContent = `${entries.length} 个标题`;
      empty.hidden = entries.length > 0; notice.hidden = true; notice.textContent = '';
    }
    function jump(node, label) {
      dialog.close(); button.setAttribute('aria-expanded', 'false');
      node.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'auto' });
      preview.focus({ preventScroll: true }); status.textContent = `已定位：${label}`;
    }
    button.addEventListener('click', () => {
      if (dialog.open) return;
      build(); status.textContent = ''; dialog.showModal(); button.setAttribute('aria-expanded', 'true');
    });
    dialog.addEventListener('close', () => button.setAttribute('aria-expanded', String(dialog.open)));
    top.addEventListener('click', () => { if (dialog.open) jump(title, '文章开头'); });
    list.addEventListener('click', event => {
      const selected = event.target.closest('[data-outline-index]');
      if (!selected || !list.contains(selected) || !dialog.open) return;
      const index = Number(selected.dataset.outlineIndex), live = collect(content);
      if (shownRevision !== revision || live.length !== entries.length
        || live.some((entry, position) => entry.node !== entries[position].node
          || entry.text !== entries[position].text || entry.level !== entries[position].level)) {
        build(); notice.textContent = '标题已更新，请重新选择'; notice.hidden = false; top.focus(); return;
      }
      if (Number.isInteger(index) && entries[index]) jump(entries[index].node, entries[index].text);
    });
    list.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const buttons = [...list.querySelectorAll('[data-outline-index]')], index = buttons.indexOf(event.target.closest('[data-outline-index]'));
      if (index < 0) return;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : event.key === 'ArrowUp' ? Math.max(0, index - 1) : event.key === 'ArrowDown' ? Math.min(buttons.length - 1, index + 1) : null;
      if (next !== null) { event.preventDefault(); buttons[next].focus(); }
    });
    function refresh() {
      revision += 1; status.textContent = '';
      entries = []; list.replaceChildren();
      if (dialog.open) {
        dialog.close(); button.setAttribute('aria-expanded', 'false'); button.focus({ preventScroll: true });
        status.textContent = '文章已更新，请重新打开篇章目录';
      }
    }
    return Object.freeze({ refresh });
  }
  return Object.freeze({ collect, create });
});
