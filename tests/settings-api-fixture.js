(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliSettingsApiFixture = factory();
})(globalThis, function buildSettingsApiFixture() {
  function install({ deferInitialRead = false, persistent = false } = {}) {
    const copy = value => JSON.parse(JSON.stringify(value));
    let values = persistent ? {
      moliSettings: JSON.parse(localStorage.getItem('moli-test-settings') || 'null'),
      moliSettingsRevision: Number(localStorage.getItem('moli-test-settings-revision') || '0')
    } : { moliSettingsRevision: 0 };
    const listeners = [];
    let initialReadStarted = false;
    window.moliImportErrors = [];window.moliSavedSettings = [];window.moliFailSettingWrites = false;
    addEventListener('error', event => { moliImportErrors.push(event.message);event.preventDefault(); });
    addEventListener('unhandledrejection', event => { moliImportErrors.push(String(event.reason));event.preventDefault(); });
    const backend = {
      async get() { return copy(values); },
      async set(items) {
        if (moliFailSettingWrites) throw new Error('synthetic write failure');
        const changes = Object.fromEntries(Object.entries(items).map(([key,value]) => [key,{oldValue:values[key],newValue:copy(value)}]));
        values = { ...values, ...copy(items) };
        if (persistent) {
          localStorage.setItem('moli-test-settings',JSON.stringify(values.moliSettings));
          localStorage.setItem('moli-test-settings-revision',String(values.moliSettingsRevision));
        }
        moliSavedSettings.push(copy(values.moliSettings));
        for (const listener of listeners) listener(changes,'local');
      }
    };
    const writer = MoliSettingsStore.createSettingsStore(backend);
    window.chrome = {
      storage: {
        local: {
          get() {
            if (deferInitialRead && !initialReadStarted) {
              initialReadStarted = true;
              return new Promise((resolve,reject) => {
                window.moliReleaseSettings = stored => { values={...values,...copy(stored)};resolve(copy(stored)); };
                window.moliRejectSettings = reject;
              });
            }
            return backend.get();
          },
          set: items => backend.set(items)
        },
        onChanged: { addListener(listener) { listeners.push(listener); } }
      },
      runtime: {
        async sendMessage(message) {
          if (message.type !== 'MOLI_SAVE_SETTINGS') throw new Error('unexpected settings runtime request');
          try { return { ok:true,...await writer.save(message.patch) }; }
          catch (error) { return { ok:false,error:error.message }; }
        }
      }
    };
    addEventListener('message', event => {
      if (event.data?.source !== 'moli-panel') return;
      postMessage({ source:'moli-host',requestId:event.data.requestId,ok:true,
        result:{titleEditor:true,bodyEditor:true,nativeRepostMode:false} },'*');
    });
  }
  return { install };
});
