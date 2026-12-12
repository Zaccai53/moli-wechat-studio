(function exposeDefinitionTests() {
  'use strict';
  window.runArticleDefinitionTests = () => {
    const assert = (value, message) => { if (!value) throw Error(message); };
    const cases = [
      ['relationships', '<dl><dt>时间</dt><dd>周五</dd><dt>地点</dt><dd>鼓楼</dd></dl>'],
      ['multiple terms and descriptions', '<dl><div><dt>墨流</dt><dt>Moli</dt><dd>排版工作台</dd><dd>校稿工具</dd></div></dl>'],
      ['nested definitions', '<dl><dt>报名</dt><dd><dl><dt>截止</dt><dd>周五</dd></dl></dd></dl>'],
      ['safe inline styles', '<dl style="padding:12px"><dt style="font-weight:700">时间</dt><dd style="margin-left:24px"><strong>周五</strong></dd></dl>']
    ];
    const results = [];
    for (const [name, html] of cases) {
      const clean = MoliArticleHtml.sanitizeHtml(html, { requireContent: true });
      assert(clean === html, `${name}: browser sanitizer changed definition structure`);
      assert(MoliArticleHtml.sanitizeHtml(clean) === html, `${name}: repeated cleaning changed definitions`);
      const container = document.createElement('div'); container.innerHTML = clean; document.body.append(container);
      try {
        const snapshot = MoliArticleExport.capture(container);
        const structure = node => [...node.querySelectorAll('dl,dt,dd')].map(el => [el.tagName, el.textContent]);
        assert(JSON.stringify(structure(container)) === JSON.stringify(structure(snapshot.element)), `${name}: export changed relationships`);
        for (const [index, element] of [...container.querySelectorAll('dl,dt,dd')].entries()) {
          const copy = snapshot.element.querySelectorAll('dl,dt,dd')[index];
          for (const property of ['display', 'margin-left', 'font-weight']) assert(copy.style.getPropertyValue(property) === getComputedStyle(element).getPropertyValue(property), `${name}: export lost ${property}`);
        }
        results.push({ name, passed: true });
      } finally { container.remove(); }
    }
    const unsafe = MoliArticleHtml.sanitizeHtml('<dl onclick="bad()"><dt>时间<script>bad()</script></dt><dd style="position:fixed"><a href="javascript:bad()">周五</a></dd></dl>');
    assert(unsafe === '<dl><dt>时间</dt><dd><a>周五</a></dd></dl>', 'definition safety changed');
    results.push({ name: 'browser safety', passed: true });
    return results;
  };
})();
