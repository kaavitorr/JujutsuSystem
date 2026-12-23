// This file is also an entry point in the systems. An inactive module is never
// loaded by Foundry. Share one listener and one set of pending writes per page.
const HUB = "legacy-hub";
const CONFIG = "core.moduleConfiguration";
const state = globalThis[Symbol.for("legacy-hub.disable.v1")] ??= {
  registered: false, disabled: false, pending: new Map(), stop: null
};

export function isHubDisabled() {
  return state.disabled;
}

function currentScope() {
  const g = globalThis.game;
  return { scope: [g?.world?.id, g?.user?.id], systemId: g?.system?.id };
}

function marker({scope, systemId}) {
  if (!Array.isArray(scope) || scope.length !== 2 ||
      ![...scope,systemId].every(id => typeof id === "string" && id.length > 0)) return null;
  return "legacy-hub:cleanup-pending:v1:" + JSON.stringify([scope,systemId]);
}

// Never clear an entire database. Abort first creation on machines which have
// never cached a package. Do not run a delayed write after a blocked open.
function editCache(name, storeName, remove) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    let missing = false, blocked = false;
    request.onupgradeneeded = () => {
      missing = true;
      request.transaction.abort();
    };
    request.onerror = event => {
      event.preventDefault();
      resolve(missing && request.error?.name === "AbortError");
    };
    request.onblocked = () => { blocked = true; resolve(false); };
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (blocked || db.version !== 1 || !db.objectStoreNames.contains(storeName)) return resolve(false);
        const tx = db.transaction(storeName, "readwrite");
        tx.onabort = () => resolve(false);
        tx.oncomplete = () => resolve(true);
        remove(tx.objectStore(storeName));
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

function removeSheets(store, scope, packageId) {
  const request = store.getAllKeys();
  request.onsuccess = () => {
    for (const key of request.result) {
      if (typeof key !== "string") continue;
      let parts;
      try { parts = JSON.parse(key); } catch { continue; }
      if (!Array.isArray(parts) || parts[0] !== scope) continue;
      if (parts.length === 5 && parts[3] === packageId && parts[4] === 2) store.delete(key);
      // Legacy keys lacked the package ID. Only the value identifies its system.
      if (parts.length === 3) {
        const candidate = store.get(key);
        candidate.onsuccess = () => {
          if (candidate.result?.id === packageId) store.delete(key);
        };
      }
    }
  };
}

async function removeCaches({scope,systemId}) {
  const tasks = [editCache("legacy-hub-private-packs", "packages", store => {
    for (const kind of ["common","profile","map","media"]) store.delete(JSON.stringify([scope,systemId,kind]));
  })];
  const sheetId = systemId === "hunter-system" ? "hunter-manga" : systemId === "oprpg-system" ? "oprpg-manga" : null;
  if (sheetId) {
    tasks.push(editCache("legacy-hub-world-atlas", "atlases", store => store.delete(JSON.stringify([systemId,scope]))));
    tasks.push(editCache("legacy-hub-premium", "sheetPackages", store => removeSheets(store, JSON.stringify(scope), sheetId)));
  }
  const results = await Promise.allSettled(tasks);
  return results.every(result => result.status === "fulfilled" && result.value);
}

// Write the retry marker synchronously, before the reload can interrupt IndexedDB.
// A second pass catches writes which had already started in a downloader.
export function purgeHubCaches(context = currentScope(), stopping) {
  const key = marker(context);
  if (!key) return Promise.resolve(false);
  const previous = state.pending.get(key);
  if (previous && !stopping) return previous;
  const token = Date.now() + "-" + Math.random();
  try { localStorage.setItem(key, token); } catch { /* Storage may be restricted. */ }
  const work = (async () => {
    let success = await removeCaches(context);
    if (stopping) {
      await Promise.allSettled([previous,stopping]);
      success = await removeCaches(context);
    }
    if (success) {
      try {
        if (localStorage.getItem(key) === token) localStorage.removeItem(key);
      } catch { /* A future startup can retry. */ }
    }
    return success;
  })().finally(() => {
    if (state.pending.get(key) === work) state.pending.delete(key);
  });
  state.pending.set(key,work);
  return work;
}

export function waitForHubCleanup() {
  const context = currentScope();
  const key = marker(context);
  if (!key) return Promise.resolve(false);
  const active = state.pending.get(key);
  if (active) return active;
  try {
    if (localStorage.getItem(key)) return purgeHubCaches(context);
  } catch { /* No accessible retry marker. */ }
  return Promise.resolve(true);
}

function disable() {
  if (state.disabled) return;
  state.disabled = true;
  let stopping;
  try {
    const result = state.stop?.();
    if (result) stopping = Promise.resolve(result).catch(error => console.warn("Legacy Hub | Erro ao encerrar", error));
  } catch (error) { console.warn("Legacy Hub | Erro ao encerrar", error); }
  void purgeHubCaches(currentScope(), stopping);
}

function onReady() {
  const module = globalThis.game?.modules?.get?.(HUB);
  if (!module || module.active === false) disable();
  else void waitForHubCleanup();
}

export function installHubDisable(stop) {
  if (typeof stop === "function") state.stop = stop;
  if (state.registered || !globalThis.Hooks) return;
  state.registered = true;
  // Foundry 14 shows reload-world-confirm before saving the setting. React to
  // the committed Setting on every client, even if the GM declines the reload.
  const changed = setting => {
    if (setting?.key === CONFIG && !setting.user && setting.value?.[HUB] === false) disable();
  };
  Hooks.on("createSetting", changed);
  Hooks.on("updateSetting", changed);
  Hooks.on("deleteSetting", setting => {
    if (setting?.key === CONFIG && !setting.user) disable();
  });
  if (globalThis.game?.ready) onReady();
  else Hooks.once("ready", onReady);
}

installHubDisable();
