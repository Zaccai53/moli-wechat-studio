(function expose(root) {
  root.MoliStorageHarness = {
    install(values = {}, failures = {}) {
      root.moliTestValues = { ...values }; root.moliTestFailures = { ...failures };
      root.moliTestErrors = []; root.moliTestStorageArmed = false;
      Object.defineProperty(root, 'localStorage', { configurable: true, value: {
        getItem(key) {
          if (moliTestFailures.get) throw new DOMException('Synthetic blocked storage', 'SecurityError');
          return moliTestValues[key] ?? null;
        },
        setItem(key, value) { moliTestValues[key] = String(value); },
        removeItem(key) { delete moliTestValues[key]; }
      } });
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        const legacyKey = key === 'document' ? 'moli-document' : key === 'drafts' ? 'moli-drafts' : '';
        if (moliTestStorageArmed && (moliTestFailures.set || (legacyKey && moliTestFailures.key === legacyKey))) {
          throw new DOMException('Synthetic quota', 'QuotaExceededError');
        }
        return put.call(this, value, key);
      };
      addEventListener('error', event => { moliTestErrors.push(event.message); event.preventDefault(); });
      addEventListener('unhandledrejection', event => { moliTestErrors.push(String(event.reason)); event.preventDefault(); });
    },
    async records() {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open('moli-local-v1', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result, tx = db.transaction('records', 'readonly'), store = tx.objectStore('records'), values = {};
          const cursor = store.openCursor();
          cursor.onsuccess = () => { if (cursor.result) { values[cursor.result.key] = cursor.result.value; cursor.result.continue(); } };
          tx.oncomplete = () => { db.close(); resolve(values); };
          tx.onabort = () => { db.close(); reject(tx.error); };
        };
      });
    }
  };
})(globalThis);
