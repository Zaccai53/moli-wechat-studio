const test = require('node:test');
const assert = require('node:assert/strict');
const { createSettingsStore } = require('../extension/settings-store');
const copy = value => JSON.parse(JSON.stringify(value));
function memory(initial = {}) {
  const state = { values: copy(initial), reads: 0, writes: [], failRead: false, failWrite: false };
  state.get = async () => { state.reads += 1; if (state.failRead) { state.failRead=false;throw Error('synthetic read failure'); }return copy(state.values); };
  state.set = async items => { if (state.failWrite) { state.failWrite=false;throw Error('synthetic write failure'); }Object.assign(state.values,copy(items));state.writes.push(copy(items)); };
  return state;
}
function gate() { let release;const promise=new Promise(resolve=>{release=resolve});return {promise,release}; }

test('settings patches merge different fields after the prior write finishes', async () => {
  const storage=memory({moliSettings:{note:'old',customTitle:'old',futureSetting:'preserved'}});
  const held=gate(),started=gate(),set=storage.set;
  storage.set=async items=>{started.release();await held.promise;return set(items)};
  const writer=createSettingsStore(storage),first=writer.save({note:'new note'});
  await started.promise;const second=writer.save({customTitle:'new title'});await Promise.resolve();
  assert.equal(storage.reads,1,'the second patch must not read a stale snapshot during the first write');
  held.release();await first;const result=await second;
  assert.deepEqual(result,{settings:{note:'new note',customTitle:'new title',futureSetting:'preserved'},revision:2});
});

test('settings patch captures input before its caller mutates the object',async()=>{
  const storage=memory(),writer=createSettingsStore(storage),patch={tailImage:{name:'first.png',dataUrl:'data:image/png;base64,AAAA'}};
  const pending=writer.save(patch);patch.tailImage.name='later.png';await pending;
  assert.equal(storage.values.moliSettings.tailImage.name,'first.png');
});

test('settings patches preserve explicit empty values, false, and image removal',async()=>{
  const storage=memory({moliSettings:{note:'old',insertBody:true,tailImage:{name:'old.png',dataUrl:'data:old'},nativePosition:'top'}});
  await createSettingsStore(storage).save({note:'',insertBody:false,tailImage:null});
  assert.deepEqual(storage.values.moliSettings,{note:'',insertBody:false,tailImage:null,nativePosition:'top'});
});

test('the most recently saved patch wins only the fields it changes',async()=>{
  const storage=memory(),writer=createSettingsStore(storage);
  await writer.save({note:'panel A'});await writer.save({note:'panel B'});await writer.save({bodyNote:'A body'});
  assert.deepEqual(storage.values.moliSettings,{note:'panel B',bodyNote:'A body'});
});

for(const kind of ['Read','Write'])test(`a failed settings ${kind.toLowerCase()} does not poison later requests`,async()=>{
  const storage=memory({moliSettings:{note:'original'}});storage['fail'+kind]=true;
  const writer=createSettingsStore(storage),failed=writer.save({note:'failed'}),next=writer.save({customTitle:'other panel'});
  await assert.rejects(failed,/synthetic/);await next;
  assert.deepEqual(storage.values.moliSettings,{note:'original',customTitle:'other panel'});
});

test('a fresh settings worker starts from persisted values and revision',async()=>{
  const storage=memory();await createSettingsStore(storage).save({note:'saved before restart'});
  const result=await createSettingsStore(storage).save({customTitle:'saved after restart'});
  assert.deepEqual(result,{settings:{note:'saved before restart',customTitle:'saved after restart'},revision:2});
});

test('oversized default images do not discard other persisted fields',async()=>{
  const storage=memory({moliSettings:{note:'keep'}});
  await createSettingsStore(storage).save({tailImage:{name:'large.png',dataUrl:'x'.repeat(5_500_001)}});
  assert.deepEqual(storage.values.moliSettings,{note:'keep',tailImage:null});
});

for(const patch of [{unknown:'value'},{insertBody:'false'},{titleMode:'invalid'},{tailImage:[]}])test(`invalid settings patch is rejected without a storage write: ${JSON.stringify(patch)}`,async()=>{
  const storage=memory();await assert.rejects(createSettingsStore(storage).save(patch));assert.equal(storage.reads,0);assert.equal(storage.writes.length,0);
});

test('corrupt persisted settings are retained rather than replaced with defaults',async()=>{
  const storage=memory({moliSettings:['unexpected']});await assert.rejects(createSettingsStore(storage).save({note:'new'}),/未覆盖/);
  assert.deepEqual(storage.values,{moliSettings:['unexpected']});assert.equal(storage.writes.length,0);
});
