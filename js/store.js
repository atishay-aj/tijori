// IndexedDB holds exactly two records: the vault header and the encrypted portfolio. Nothing readable.
const DB = 'tijori';
const STORE = 'vault';

let dbp;
function db() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      const d = req.result;
      // let another tab upgrade or delete the database instead of blocking it forever
      d.onversionchange = () => { d.close(); dbp = null; };
      resolve(d);
    };
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const loadVault = async () => {
  const [header, data] = await Promise.all([tx('readonly', (s) => s.get('header')), tx('readonly', (s) => s.get('data'))]);
  return header ? { header, data } : null;
};

/** Writes header and data in one transaction so they never get out of step. */
export const saveVault = (header, data) => tx('readwrite', (s) => { s.put(header, 'header'); if (data) s.put(data, 'data'); });

export const saveData = (data) => tx('readwrite', (s) => s.put(data, 'data'));

/** Sync bookkeeping (no portfolio data): last server version seen and whether local changes await upload. */
const META0 = { version: 0, dirty: false, headerDirty: false, lastSync: null };
export const getMeta = async () => ({ ...META0, ...((await tx('readonly', (s) => s.get('sync'))) || {}) });
export const setMeta = (m) => tx('readwrite', (s) => s.put(m, 'sync'));

export const eraseVault =() => tx('readwrite', (s) => s.clear());

/** Ask the browser not to evict our storage under pressure. Installed PWAs usually get it. */
export async function persist() {
  try { return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false; }
  catch { return false; }
}
