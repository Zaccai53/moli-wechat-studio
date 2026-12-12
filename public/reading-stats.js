(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliReadingStats = factory();
})(globalThis, function buildReadingStats() {
  'use strict';
  const segmenters = new WeakMap();
  const nonReading = /^[\s\p{Default_Ignorable_Code_Point}]*$/u;
  function count(text, Segmenter = globalThis.Intl?.Segmenter) {
    if (typeof text !== 'string') return null;
    if (nonReading.test(text)) return 0;
    if (typeof Segmenter !== 'function') return null;
    try {
      if (!segmenters.has(Segmenter)) segmenters.set(Segmenter, new Segmenter('zh', { granularity: 'grapheme' }));
      let characters = 0;
      for (const { segment } of segmenters.get(Segmenter).segment(text)) if (!nonReading.test(segment)) characters += 1;
      return characters;
    } catch { return null; }
  }
  function measure(content, Segmenter) {
    try {
      // innerText keeps paragraph/cell boundaries and follows rendered-text
      // semantics. Counting the complete element does not depend on scroll.
      const characters = count(content.innerText, Segmenter);
      return characters === null ? null : { characters, minutes: Math.ceil(characters / 450) };
    } catch { return null; }
  }
  return Object.freeze({ count, measure });
});
