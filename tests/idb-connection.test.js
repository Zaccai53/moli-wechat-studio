const test = require('node:test');
const assert = require('node:assert/strict');
const { localIdb } = require('./helpers/local-idb.cjs');
const { createShared } = require('../public/local-store.js');
const { createVault } = require('../extension/model-vault.js');

function databaseFixture() {
  const backing = localIdb(), connections = [], controls = {};
  const indexedDB = { open(...args) {
    const request = {}, native = backing.indexedDB.open(...args);
    function result() {
      if (request.result) return;
      let closed = false;
      request.result = { createObjectStore: (...args) => native.result.createObjectStore(...args),
        close() { closed = true; },
        transaction(...args) {
          if (closed) throw new DOMException('Connection is closed', 'InvalidStateError');
          if (controls.failCreation) { const name = controls.failCreation; controls.failCreation = null; throw new DOMException('Synthetic creation failure', name); }
          return native.result.transaction(...args);
        }
      };
      connections.push(request.result);
    }
    native.onupgradeneeded = () => { result(); request.onupgradeneeded?.(); };
    native.onsuccess = () => { result(); request.onsuccess?.(); };
    return request;
  } };
  return { indexedDB, connections, controls, writes: backing.writes,
    forceClose(connection = connections.at(-1)) { connection.close(); connection.onclose?.(); } };
}
function fixture(kind) {
  const f = databaseFixture();
  if (kind === 'documents') {
    const store = createShared(() => ({ getItem: () => null }), {}, { indexedDB: f.indexedDB });
    f.write = async text => { const r = await store.saveDraft({ version: 1, mode: 'write', markdown: text }, 'synthetic'); if (!r.ok) throw Error(r.error); };
    f.read = async () => { const r = await store.readDrafts(); if (r.unreadable) throw Error(r.issue); return r.drafts.map(d => d.document.markdown); };
    f.expected = ['before']; f.after = ['after', 'before'];
  } else {
    const vault = createVault(f.indexedDB);
    f.write = text => vault.set({ model: text, apiKey: 'synthetic-only' });
    f.read = async () => (await vault.get()).model;
    f.expected = 'before'; f.after = 'after';
  }
  return f;
}
for (const kind of ['documents', 'credentials']) {
  test(`IDB connection ${kind}: next explicit read reopens a closed connection without changing records`, async () => {
    const f = fixture(kind); await f.write('before'); const writes = f.writes.length;
    f.connections[0].close(); await assert.rejects(f.read());
    assert.equal(f.connections.length, 1, 'failed operation must not replay automatically');
    assert.deepEqual(await f.read(), f.expected); assert.equal(f.connections.length, 2); assert.equal(f.writes.length, writes);
  });
  test(`IDB connection ${kind}: native close notification invalidates the cache before the next operation`, async () => {
    const f = fixture(kind); await f.write('before'); const writes = f.writes.length;
    f.forceClose(); assert.deepEqual(await f.read(), f.expected); assert.equal(f.connections.length, 2); assert.equal(f.writes.length, writes);
  });
  test(`IDB connection ${kind}: a failed transaction start does not replay a write`, async () => {
    const f = fixture(kind); await f.write('before'); const writes = f.writes.length;
    f.connections[0].close(); await assert.rejects(f.write('after'));
    assert.equal(f.writes.length, writes); assert.equal(f.connections.length, 1);
    await f.write('after'); assert.deepEqual(await f.read(), f.after); assert.equal(f.connections.length, 2);
  });
  test(`IDB connection ${kind}: unrelated transaction errors keep the current connection available`, async () => {
    const f = fixture(kind); await f.write('before'); f.controls.failCreation = 'QuotaExceededError';
    await assert.rejects(f.read()); assert.deepEqual(await f.read(), f.expected); assert.equal(f.connections.length, 1);
  });
  test(`IDB connection ${kind}: a late close from an older handle cannot invalidate the replacement`, async () => {
    const f = fixture(kind); await f.write('before'); const old = f.connections[0];
    f.forceClose(old); assert.deepEqual(await f.read(), f.expected); assert.equal(f.connections.length, 2);
    old.onclose?.(); assert.deepEqual(await f.read(), f.expected); assert.equal(f.connections.length, 2);
  });
}
