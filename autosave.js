export function createAutosave({ snapshot, save, onStatus, onError, delay = 500 }) {
  let version = 0;
  let savedVersion = 0;
  let timer;
  let running;

  function changed() {
    version += 1;
    onStatus("dirty");
    clearTimeout(timer);
    timer = setTimeout(() => { flush().catch(onError); }, delay);
  }

  function flush() {
    clearTimeout(timer);
    if (running) return running;
    if (version === savedVersion) return Promise.resolve();
    onStatus("saving");
    running = (async () => {
      while (savedVersion < version) {
        const savingVersion = version;
        await save(structuredClone(snapshot()));
        savedVersion = savingVersion;
      }
      onStatus("saved");
    })().catch((error) => {
      onStatus("error");
      throw error;
    }).finally(() => { running = undefined; });
    return running;
  }

  return {
    changed,
    flush,
    get dirty() { return version !== savedVersion; },
    dispose() { clearTimeout(timer); },
  };
}
