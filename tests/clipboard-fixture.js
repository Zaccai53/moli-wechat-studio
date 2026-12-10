(function () {
  const nativeItem = window.ClipboardItem;
  const nativeSelection = window.getSelection.bind(window);
  let state;
  const legacy = mode => mode.startsWith('legacy');
  function install(mode) {
    state = { mode, calls: 0, commands: 0, items: [], pending: [], copied: 'sentinel', selectedDuringCopy: '', expectedSelection: '' };
    document.getElementById('toastRegion').replaceChildren();
    window.getSelection = mode === 'legacy-missing-selection' ? () => null : nativeSelection;
    window.ClipboardItem = legacy(mode) ? undefined : nativeItem;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: legacy(mode) ? undefined : {
      async write(items) {
        state.calls += 1;
        state.items.push(items[0]);
        if (mode === 'modern-reject') throw new DOMException('Synthetic denied clipboard', 'NotAllowedError');
        if (mode === 'modern-pending') await new Promise(resolve => state.pending.push(resolve));
        state.copied = await (await items[0].getType('text/html')).text();
      }
    } });
    document.execCommand = command => {
      if (command !== 'copy') throw new Error('Unexpected synthetic command');
      state.commands += 1;
      state.selectedDuringCopy = nativeSelection().toString();
      if (mode === 'legacy-throw') throw new Error('Synthetic denied legacy copy');
      if (mode === 'legacy-false') return false;
      state.copied = document.getElementById('articleContent').innerHTML;
      return true;
    };
    return mode;
  }
  function selectOriginal() {
    const node = document.querySelector('#articleContent p').firstChild;
    const range = document.createRange();
    range.setStart(node, 0); range.setEnd(node, Math.min(node.textContent.length, 6));
    const selection = nativeSelection(); selection.removeAllRanges(); selection.addRange(range);
    state.expectedSelection = selection.toString();
    return state.expectedSelection;
  }
  async function read() {
    const button = document.getElementById('copyButton');
    const item = state.items.at(-1);
    return {
      mode: state.mode, calls: state.calls, commands: state.commands, copied: state.copied,
      selection: nativeSelection().toString(), expectedSelection: state.expectedSelection,
      selectedDuringCopy: state.selectedDuringCopy, pending: state.pending.length,
      html: item ? await (await item.getType('text/html')).text() : '',
      text: item ? await (await item.getType('text/plain')).text() : '',
      disabled: button.disabled, busy: button.getAttribute('aria-busy'), label: button.textContent,
      focus: document.activeElement.id, messages: [...document.querySelectorAll('#toastRegion .toast')].map(node => ({ text: node.textContent, error: node.classList.contains('error') }))
    };
  }
  function settle() { for (const resolve of state.pending.splice(0)) resolve(); }
  window.MoliClipboardFixture = { install, selectOriginal, read, settle };
})();
