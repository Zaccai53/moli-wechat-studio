'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ArticleHtml = require('../../extension/lib/article-html.js');

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function panel(options = {}) {
  const elements = new Map();
  const node = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      value: '', checked: false, hidden: false, disabled: false, textContent: '', dataset: {}, listeners: {},
      addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); },
      dispatch(type) { for (const listener of this.listeners[type] || []) listener({ target: this }); }
    });
    return elements.get(selector);
  };
  node('#note').value = '当前保留的荐语';
  const config = { revision: 'synthetic-revision', model: 'arbitrary:model', auto: true, endpoint: 'https://model.synthetic.example/v1' };
  const state = { native: { title: '原文 A', text: '原文 A 的具体内容' }, reads: 0, calls: [], nativeError: false };
  const context = {
    document: { querySelector: node }, URL, editedSettings: new Set(), pendingSettings: new Set(),
    MoliModelApi: { endpoint: value => new URL(value.endpoint) },
    MoliArticleHtml: { articleText: ArticleHtml.articleText, parseInertHtml: () => ({ querySelector: selector => selector === '#js_content' ? { textContent: '合成公开原文', childNodes: [{ nodeType: 3, nodeValue: '合成公开原文' }], querySelectorAll: () => [] } : null }) },
    chrome: { runtime: { async sendMessage(message) {
      if (message.type === 'MOLI_MODEL_GET') return { ok: true, config };
      if (message.type === 'MOLI_FETCH_ARTICLE') return { ok: true, html: 'synthetic article HTML' };
      if (message.type === 'MOLI_MODEL_GENERATE') {
        state.calls.push(message);
        if (options.generate) return options.generate(message, state);
        return { ok: true, text: '基于当前原文生成的荐语', revision: config.revision };
      }
      throw Error('Unexpected synthetic message');
    } } },
    async request(action) {
      if (action !== 'GET_REPOST_ARTICLE') throw Error('Unexpected native action');
      state.reads += 1;
      if (options.read) return options.read(state);
      if (state.nativeError) throw Error('Owned native read unavailable');
      return { ...state.native };
    }
  };
  context.window = context; context.globalThis = context;
  const root = process.env.MOLI_MODEL_PANEL_ROOT || path.resolve(__dirname, '../..');
  vm.runInNewContext(fs.readFileSync(path.join(root, 'extension/model-panel.js'), 'utf8'), context);
  return {
    state, node, config, api: context.MoliModelPanel,
    input(selector, value) { node(selector).value = value; node(selector).dispatch('input'); },
    click(selector) { node(selector).dispatch('click'); }
  };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
module.exports = { panel, deferred, flush };
