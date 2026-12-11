(function initMoliMarkdown(global) {
  'use strict';

  const THEMES = {
    clear: {
      accent: '#2f9aa5', accentSoft: '#edf8f8', ink: '#34424d', heading: '#1d2d3a', mark: '#ccebed',
      bodyFont: 'Optima-Regular, PingFangTC-light, PingFang SC, Microsoft YaHei, sans-serif',
      titleFont: 'Songti SC, STSong, serif'
    },
    zen: {
      accent: '#65756a', accentSoft: '#f2f4ee', ink: '#454d47', heading: '#354039', mark: '#dfe5d8',
      bodyFont: 'Songti SC, STSong, serif', titleFont: 'Songti SC, STSong, serif'
    },
    pulse: {
      accent: '#f25f55', accentSoft: '#fff1ef', ink: '#34404f', heading: '#17243b', mark: '#ffd4cf',
      bodyFont: 'PingFang SC, Microsoft YaHei, sans-serif', titleFont: 'PingFang SC, Microsoft YaHei, sans-serif'
    }
  };

  function escapeHtml(value = '') {
    return String(value).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  const inlineParser = typeof module !== 'undefined' && module.exports
    ? require('./inline-markdown.js') : global.MoliInlineMarkdown;

  function render(markdown, options = {}) {
    const themeName = Object.hasOwn(THEMES, options.theme) ? options.theme : 'clear';
    return inlineParser.renderDocument(markdown, { theme: THEMES[themeName], themeName,
      fontSize: options.fontSize, rhythm: options.rhythm, allowDataImages: true });
  }

  function title(markdown) { return inlineParser.truncateText(inlineParser.documentTitle(markdown), 64); }

  const api = { render, title, escapeHtml, THEMES, truncateText: inlineParser.truncateText };
  global.MoliMarkdown = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
