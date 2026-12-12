(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliModelVault = factory();
})(globalThis, function buildModelVault() {
  function createVault(indexedDB) {
    let opening, connection;
    function invalidate(db) {
      if (connection === db) { opening = null; connection = null; }
    }
    function open() {
      if (!opening) opening=new Promise((resolve,reject)=>{
        if (!indexedDB) return reject(Error('模型凭据存储不可用'));
        const request=indexedDB.open('moli-model-connection',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('connection');
        request.onsuccess=()=>{
          const db=request.result;connection=db;
          db.onclose=()=>invalidate(db);
          db.onversionchange=()=>{db.close();invalidate(db);};
          resolve(db);
        };
        request.onerror=()=>reject(Error('模型凭据读取失败'));
      }).catch(error=>{opening=null;throw error;});
      return opening;
    }
    async function transaction(mode,action) {
      const db=await open();
      return new Promise((resolve,reject)=>{
        let tx;
        try { tx=db.transaction('connection',mode); }
        catch(error) {
          // Only discard the unusable handle; the failed write is not retried.
          if(error?.name==='InvalidStateError')invalidate(db);
          throw error;
        }
        let value;
        const request=action(tx.objectStore('connection'));
        request.onsuccess=()=>{value=request.result;};
        tx.oncomplete=()=>resolve(value || null);
        tx.onerror=tx.onabort=()=>reject(Error('模型凭据存取失败，原配置未确认更新'));
      });
    }
    return {get:()=>transaction('readonly',store=>store.get('active')),set:value=>transaction('readwrite',store=>store.put(value,'active')),clear:()=>transaction('readwrite',store=>store.delete('active'))};
  }
  return {createVault};
});
