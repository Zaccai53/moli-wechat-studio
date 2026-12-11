const test = require('node:test');
const assert = require('node:assert/strict');

function loadWorker(fetchImplementation, storage) {
  const workerPath = require.resolve('../extension/service-worker.js');
  delete require.cache[workerPath];
  let listener;
  global.chrome = {
    storage: storage ? { local: storage } : undefined,
    runtime: {
      onMessage: {
        addListener(value) { listener = value; }
      }
    }
  };
  global.fetch = fetchImplementation;
  require(workerPath);
  return listener;
}

function send(listener, url) {
  return new Promise(resolve => {
    const keepsChannelOpen = listener(
      { type: 'MOLI_FETCH_ARTICLE', url },
      {},
      resolve
    );
    assert.equal(keepsChannelOpen, true);
  });
}

test.afterEach(() => {
  delete global.chrome;
  delete global.fetch;
});

test('rejects a fetch that leaves the permitted WeChat host', async () => {
  const listener = loadWorker(async () => ({
    ok: true,
    status: 200,
    url: 'https://attacker.example/redirected',
    text: async () => '<div id="js_content">untrusted</div>'
  }));

  const result = await send(listener, 'https://mp.weixin.qq.com/s/example');
  assert.equal(result.ok, false);
  assert.match(result.error, /跳转|域名|安全/);
});

test('does not follow a redirect outside WeChat', async () => {
  let calls = 0;
  let requestOptions;
  const listener = loadWorker(async (_url, options) => {
    calls += 1;
    requestOptions = options;
    return {
      ok: false,
      status: 302,
      url: 'https://mp.weixin.qq.com/s/example',
      headers: new Headers({ location: 'http://127.0.0.1/private' })
    };
  });

  const result = await send(listener, 'https://mp.weixin.qq.com/s/example');
  assert.equal(result.ok, false);
  assert.match(result.error, /未授权域名/);
  assert.equal(calls, 1);
  assert.equal(requestOptions.redirect, 'manual');
});

test('bounds article fetches with an abort signal', async () => {
  let requestOptions;
  const listener = loadWorker(async (_url, options) => {
    requestOptions = options;
    return {
      ok: true,
      status: 200,
      url: 'https://mp.weixin.qq.com/s/example',
      body: new Response('<div id="js_content">article</div>').body
    };
  });

  const result = await send(listener, 'https://mp.weixin.qq.com/s/example');
  assert.equal(result.ok, true);
  assert.ok(requestOptions.signal instanceof AbortSignal);
});

test('settings messages merge in the actual service worker and keep the response channel open', async () => {
  let values = { moliSettings: { note: 'original', customTitle: 'original' } };
  const listener = loadWorker(() => { throw Error('no article request expected'); }, {
    async get() { return structuredClone(values); },
    async set(items) { values = { ...values, ...structuredClone(items) }; }
  });
  const save = patch => new Promise(resolve => {
    assert.equal(listener({ type: 'MOLI_SAVE_SETTINGS', patch }, {}, resolve), true);
  });
  const [first, second] = await Promise.all([save({ note: 'panel A' }), save({ customTitle: 'panel B' })]);
  assert.equal(first.ok, true); assert.equal(second.ok, true);
  assert.deepEqual(second.settings, { note: 'panel A', customTitle: 'panel B' });
  assert.equal(values.moliSettingsRevision, 2);
});

test('settings message failures return an error without breaking subsequent saves', async () => {
  let values = {};
  const listener = loadWorker(() => { throw Error('no article request expected'); }, {
    async get() { return values; }, async set(items) { values = structuredClone(items); }
  });
  const save = patch => new Promise(resolve => listener({ type: 'MOLI_SAVE_SETTINGS', patch }, {}, resolve));
  assert.equal((await save({ unknown: 'not a setting' })).ok, false);
  assert.equal((await save({ note: 'valid request' })).ok, true);
  assert.equal(values.moliSettings.note, 'valid request');
});

test('unrelated runtime messages neither read nor write default settings', () => {
  const unexpected = () => { throw Error('unexpected storage operation'); };
  const listener = loadWorker(unexpected, { get: unexpected, set: unexpected });
  assert.equal(listener({ type: 'OTHER_FEATURE' }, {}, unexpected), false);
});

test('model messages reject content scripts and unrelated extension frames before any I/O', async () => {
  const unexpected=()=>{throw Error('must not access credentials or network');};
  const listener=loadWorker(unexpected,{get:unexpected,set:unexpected});
  chrome.runtime.id='synthetic-extension';chrome.runtime.getURL=file=>`chrome-extension://synthetic-extension/${file}`;
  for(const sender of [{id:chrome.runtime.id,url:'https://mp.weixin.qq.com/cgi-bin/appmsg'},{id:chrome.runtime.id,url:chrome.runtime.getURL('other.html')},{id:'other',url:chrome.runtime.getURL('panel.html')}]) {
    const result=await new Promise(resolve=>assert.equal(listener({type:'MOLI_MODEL_GET'},sender,resolve),true));
    assert.equal(result.ok,false);assert.match(result.error,/仅允许/);
  }
});

test('trusted panel model requests use the worker adapter without exposing its stored key', async () => {
  let stored=null;
  global.MoliModelVault={createVault:()=>({get:async()=>stored,set:async value=>{stored=structuredClone(value);},clear:async()=>{stored=null;}})};
  try {
    const listener=loadWorker(async()=>new Response(JSON.stringify({choices:[{message:{content:'合成荐语'},finish_reason:'stop'}]})));
    chrome.runtime.id='synthetic-extension';chrome.runtime.getURL=file=>`chrome-extension://synthetic-extension/${file}`;
    chrome.permissions={contains:async()=>true};
    const sender={id:chrome.runtime.id,url:chrome.runtime.getURL('panel.html')};
    const send=message=>new Promise(resolve=>assert.equal(listener(message,sender,resolve),true));
    const saved=await send({type:'MOLI_MODEL_SAVE',expectedRevision:null,config:{endpoint:'https://custom.example/v1',protocol:'chat',model:'any-model',auth:'bearer',apiKey:'synthetic-key'}});
    assert.equal(saved.ok,true);assert.equal(saved.config.hasKey,true);assert.equal(saved.config.apiKey,undefined);
    assert.equal((await send({type:'MOLI_MODEL_GENERATE',expectedRevision:saved.config.revision,article:{text:'合成原文'}})).text,'合成荐语');
    const stale=await send({type:'MOLI_MODEL_GENERATE',article:{text:'不应发给模型'}});
    assert.equal(stale.ok,false);assert.equal(stale.errorCode,'connection_changed');
    await send({type:'MOLI_MODEL_CLEAR',expectedRevision:saved.config.revision});assert.equal((await send({type:'MOLI_MODEL_GET'})).config,null);
  } finally {delete global.MoliModelVault;}
});
