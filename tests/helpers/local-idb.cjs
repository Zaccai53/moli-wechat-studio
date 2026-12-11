// A serialized, rollback-capable IDB test double. Browser fixtures separately
// verify native transaction ordering; this double exercises the failure policy.
function localIdb(initial = {}) {
  const values = structuredClone(initial), controls = {}, writes = [];
  const queue = [];
  let busy = false, created = false;
  function pump() {
    if (busy || !queue.length) return;
    busy = true; queue.shift()();
  }
  const db = { createObjectStore() {}, close() {}, transaction(name, mode) {
    const tx = { error: null };
    let active = true, started = false, pending = 0, staged, operations = [];
    const finish = error => {
      if (!active) return;
      active = false;
      if (error) { tx.error = error; tx.onerror?.(); tx.onabort?.(); }
      else { if (mode === 'readwrite') { for (const key of Object.keys(values)) delete values[key]; Object.assign(values, staged); writes.push(...operations); } tx.oncomplete?.(); }
      busy = false; queueMicrotask(pump);
    };
    const complete = () => queueMicrotask(() => {
      if (!active || pending) return;
      if (controls.failCommit && mode === 'readwrite') return finish(new DOMException('Synthetic commit failure', 'QuotaExceededError'));
      finish();
    });
    const schedule = (key, value, write) => {
      const request = {}; pending += 1;
      const run = () => queueMicrotask(() => {
        if (!active) return;
        try {
          if ((!write && controls.failReadKey === key) || (write && controls.failPutKey === key)) throw new DOMException('Synthetic storage failure', write ? 'QuotaExceededError' : 'UnknownError');
          if (write) {
            if (mode !== 'readwrite') throw new DOMException('Readonly transaction', 'ReadOnlyError');
            staged[key] = structuredClone(value); operations.push(key);
          } else request.result = structuredClone(staged[key]);
          request.onsuccess?.();
          pending -= 1; complete();
        } catch (error) { finish(error); }
      });
      if (started) run(); else waiting.push(run);
      return request;
    };
    const waiting = [];
    tx.objectStore = () => ({ get: key => schedule(key), put: (value, key) => {
      if (!active) throw new DOMException('Transaction is inactive', 'TransactionInactiveError');
      const request = schedule(key, value, true);
      if (controls.abortOnPutKey === key) tx.abort();
      return request;
    } });
    tx.abort = () => {
      if (!active) throw new DOMException('Transaction already ended', 'InvalidStateError');
      finish(new DOMException('Synthetic abort', 'AbortError'));
    };
    queue.push(() => { staged = structuredClone(values); started = true; for (const run of waiting) run(); complete(); });
    queueMicrotask(pump);
    return tx;
  } };
  const indexedDB = { open() {
    if (controls.failOpen) throw new Error('Synthetic open failure');
    const request = {};
    queueMicrotask(() => {
      request.result = db;
      if (!created) { created = true; request.onupgradeneeded?.(); }
      request.onsuccess?.();
    });
    return request;
  } };
  return { indexedDB, values, controls, writes };
}
module.exports = { localIdb };
