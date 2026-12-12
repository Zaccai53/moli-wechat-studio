(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliImageInspection = factory();
})(globalThis, function buildImageInspection() {
  'use strict';
  const stateOf = image => !image.complete ? 'pending' : image.naturalWidth > 0 ? 'loaded' : 'failed';
  const collect = content => [...content.querySelectorAll('img')].map(node => ({
    node, source: node.getAttribute('src'), alt: node.getAttribute('alt') || ''
  }));
  function create({ button, dialog, list, count, empty, status, preview, content }) {
    const document = content.ownerDocument;
    let entries = [], shownEntries = null;
    function describe(entry) {
      const state = stateOf(entry.node);
      return state === 'loaded' ? `已加载 · ${entry.node.naturalWidth} × ${entry.node.naturalHeight}`
        : state === 'failed' ? '未能加载' : '加载中';
    }
    function update() {
      const totals = { loaded: 0, failed: 0, pending: 0 };
      entries.forEach(entry => { totals[stateOf(entry.node)] += 1; });
      button.textContent = `图片（${entries.length}）`;
      button.setAttribute('aria-label', `检查正文图片，共${entries.length}张，${totals.failed}张未能加载，${totals.pending}张加载中`);
      button.setAttribute('data-image-problem', String(totals.failed > 0));
      count.textContent = `${entries.length} 张图片 · 已加载 ${totals.loaded} · 未能加载 ${totals.failed} · 加载中 ${totals.pending}`;
      for (const entry of entries) {
        if (entry.stateLabel) {
          entry.stateLabel.textContent = describe(entry);
          entry.stateLabel.dataset.state = stateOf(entry.node);
        }
      }
    }
    function build() {
      shownEntries = entries;
      list.replaceChildren(...entries.map((entry, index) => {
        const item = document.createElement('li'), select = document.createElement('button');
        select.type = 'button'; select.dataset.imageIndex = String(index);
        const number = document.createElement('span'); number.className = 'image-inspection-number';
        number.setAttribute('aria-hidden', 'true'); number.textContent = String(index + 1).padStart(2, '0');
        const label = document.createElement('span'); label.className = 'image-inspection-label';
        label.textContent = entry.alt.replace(/\s+/g, ' ').trim() || '未填写替代文字';
        const stateLabel = document.createElement('span'); stateLabel.className = 'image-inspection-state';
        select.append(number, label, stateLabel); item.append(select);
        entry.button = select; entry.stateLabel = stateLabel;
        return item;
      }));
      empty.hidden = entries.length > 0;
      update();
    }
    function refresh() {
      status.textContent = '';
      for (const entry of entries) {
        entry.node.removeEventListener('load', entry.listener);
        entry.node.removeEventListener('error', entry.listener);
      }
      entries = collect(content); shownEntries = null; list.replaceChildren();
      for (const entry of entries) {
        entry.listener = update;
        entry.node.addEventListener('load', entry.listener);
        entry.node.addEventListener('error', entry.listener);
      }
      update();
      if (dialog.open) {
        dialog.close(); button.setAttribute('aria-expanded', 'false'); button.focus({ preventScroll: true });
        status.textContent = '文章或图片已改变，请重新打开图片检查';
      }
    }
    button.addEventListener('click', () => {
      if (dialog.open) return;
      // Recollect DOM sources too: a browser/editor can replace an image
      // without a workbench input. No probe, new Image, or retry is issued.
      refresh(); build(); status.textContent = '';
      dialog.showModal(); button.setAttribute('aria-expanded', 'true');
    });
    dialog.addEventListener('close', () => button.setAttribute('aria-expanded', String(dialog.open)));
    list.addEventListener('click', event => {
      const selected = event.target.closest('[data-image-index]');
      if (!dialog.open || !selected || !list.contains(selected)) return;
      const live = collect(content);
      if (shownEntries !== entries || live.length !== entries.length
        || live.some((entry, index) => entry.node !== entries[index].node
          || entry.source !== entries[index].source || entry.alt !== entries[index].alt)) {
        refresh(); return;
      }
      const entry = entries[Number(selected.dataset.imageIndex)];
      if (!entry) return;
      const style = document.defaultView.getComputedStyle(entry.node);
      if (!entry.node.getClientRects().length || style.visibility === 'hidden' || style.visibility === 'collapse') {
        status.textContent = '这张图片当前未显示，无法定位；请检查正文或原图'; return;
      }
      dialog.close(); button.setAttribute('aria-expanded', 'false');
      entry.node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
      preview.focus({ preventScroll: true });
      status.textContent = `已定位第 ${Number(selected.dataset.imageIndex) + 1} 张图片：${describe(entry)}`;
    });
    list.addEventListener('keydown', event => {
      if (!dialog.open) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const buttons = entries.map(entry => entry.button), index = buttons.indexOf(event.target.closest('[data-image-index]'));
      if (index < 0) return;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : event.key === 'ArrowUp' ? Math.max(0, index - 1) : event.key === 'ArrowDown' ? Math.min(buttons.length - 1, index + 1) : null;
      if (next !== null) { event.preventDefault(); buttons[next].focus(); }
    });
    return Object.freeze({ refresh });
  }
  return Object.freeze({ create });
});
