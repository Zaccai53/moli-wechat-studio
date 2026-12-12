(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliTablePreview = factory();
})(globalThis, function buildTablePreview() {
  'use strict';
  const attribute = 'data-moli-table-preview';
  function create(content) {
    const document = content.ownerDocument, view = document.defaultView;
    let regions = [], frame = null, disposed = false;
    function update() {
      for (const region of regions) {
        const overflowing = region.scrollWidth > region.clientWidth + 1;
        if (overflowing) {
          region.setAttribute('tabindex', '0');
          region.setAttribute('role', 'region');
          region.setAttribute('aria-label', '表格，可左右滚动查看完整内容');
          region.setAttribute('title', '左右滚动查看完整表格；键盘可使用左右方向键');
        } else {
          for (const name of ['tabindex', 'role', 'aria-label', 'title']) region.removeAttribute(name);
        }
      }
    }
    function schedule() {
      if (disposed || frame !== null) return;
      frame = view.requestAnimationFrame(() => { frame = null; if (!disposed) update(); });
    }
    const observer = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(schedule) : null;
    view.addEventListener('resize', schedule);
    // A font swap can change a table's intrinsic width without new input.
    document.fonts?.ready.then(schedule);
    function refresh() {
      if (disposed) return;
      observer?.disconnect(); regions = [];
      for (const table of content.querySelectorAll('table')) {
        // One scroll surface contains a whole nested table, preserving its
        // native row/cell structure and avoiding competing nested scrollbars.
        if (table.parentElement.closest('table')) continue;
        let region = table.parentElement;
        if (region.getAttribute(attribute) !== 'scroll') {
          region = document.createElement('div');
          region.setAttribute(attribute, 'scroll');
          table.parentElement.insertBefore(region, table);
          region.appendChild(table);
        }
        regions.push(region);
        observer?.observe(region); observer?.observe(table);
      }
      update();
    }
    function dispose() {
      disposed = true; observer?.disconnect(); regions = [];
      view.removeEventListener('resize', schedule);
      if (frame !== null) view.cancelAnimationFrame(frame);
      frame = null;
    }
    return Object.freeze({ refresh, dispose });
  }
  return Object.freeze({ create });
});
