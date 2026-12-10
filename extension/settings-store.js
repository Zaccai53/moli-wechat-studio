(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliSettingsStore = factory();
})(globalThis, function buildSettingsStore() {
  const textFields = new Set(['customTitle', 'noteTitle', 'note', 'bodyNote']);
  const choices = { titleMode: ['prefix', 'custom'], nativePosition: ['top', 'bottom'] };
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const copy = value => JSON.parse(JSON.stringify(value));
  function preparePatch(patch) {
    if (!object(patch) || !Object.keys(patch).length) throw new Error('没有需要保存的默认设置');
    const result = {};
    for (const [field, value] of Object.entries(patch)) {
      if (textFields.has(field)) {
        if (typeof value !== 'string') throw new Error('默认设置文字格式不正确');
      } else if (Object.hasOwn(choices, field)) {
        if (!choices[field].includes(value)) throw new Error('默认设置选项不正确');
      } else if (field === 'insertBody') {
        if (typeof value !== 'boolean') throw new Error('默认设置开关格式不正确');
      } else if (field === 'tailImage') {
        if (value !== null && (!object(value) || typeof value.dataUrl !== 'string')) throw new Error('默认图片格式不正确');
      } else throw new Error('不支持的默认设置字段');
      result[field] = field === 'tailImage' && value?.dataUrl?.length > 5_500_000 ? null : copy(value);
    }
    return result;
  }
  function createSettingsStore(storage) {
    let queue = Promise.resolve();
    return {
      save(patch) {
        let prepared;
        try { prepared = preparePatch(patch); }
        catch (error) { return Promise.reject(error); }
        const job = queue.then(async () => {
          if (!storage?.get || !storage?.set) throw new Error('默认设置存储不可用');
          // Re-read persistent values for every operation, including after a
          // worker restart. The in-memory queue only orders this worker's work.
          const stored = await storage.get(['moliSettings', 'moliSettingsRevision']);
          const current = stored?.moliSettings;
          if (current != null && !object(current)) throw new Error('原有默认设置格式异常，未覆盖已存数据');
          const revision = stored?.moliSettingsRevision ?? 0;
          if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) throw new Error('默认设置版本异常，未覆盖已存数据');
          const settings = { ...(current || {}), ...prepared };
          await storage.set({ moliSettings: settings, moliSettingsRevision: revision + 1 });
          return { settings, revision: revision + 1 };
        });
        queue = job.catch(() => {});
        return job;
      }
    };
  }
  return { createSettingsStore };
});
