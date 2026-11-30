// Corel tab drawings, saved in this browser (own IndexedDB database, separate from the other tabs).
const DB = 'foldlab-corel', STORE = 'docs';

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), out = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); res(out && 'result' in out ? out.result : undefined); };
    t.onerror = () => { db.close(); rej(t.error); };
  });
}
/** doc: { id?, name, data: {shapes, layers, guides, page, active}, thumb } */
export async function saveDoc(doc) {
  const item = { ...doc, id: doc.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, savedAt: Date.now() };
  await tx('readwrite', s => s.put(item));
  return item;
}
export const listDocs = async () => ((await tx('readonly', s => s.getAll())) || []).sort((a, b) => b.savedAt - a.savedAt);
export const getDoc = id => tx('readonly', s => s.get(id));
export const deleteDoc = id => tx('readwrite', s => s.delete(id));
