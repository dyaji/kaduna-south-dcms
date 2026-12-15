// Offline queue for field reports. Reports (with compressed photos) are kept in IndexedDB until the
// server accepts them. Each carries a client_uuid, so a retry after a dropped connection never duplicates.
import { api } from './lib.js';

const DB = 'dcms-offline'; const STORE = 'reports';
function idb() {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'client_uuid' });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function tx(mode, fn) {
  const db = await idb();
  return new Promise((ok, no) => {
    const t = db.transaction(STORE, mode); const s = t.objectStore(STORE); const out = fn(s);
    t.oncomplete = () => ok(out?.result ?? out); t.onerror = () => no(t.error);
  });
}
export const enqueue = (report) => tx('readwrite', (s) => s.put({ ...report, queued_at: new Date().toISOString() }));
export const queued = () => tx('readonly', (s) => s.getAll());
export const queueCount = () => tx('readonly', (s) => s.count());
const remove = (id) => tx('readwrite', (s) => s.delete(id));
const mark = (r, error) => tx('readwrite', (s) => s.put({ ...r, error }));

let running = false;
export async function syncQueue() {
  if (running || !navigator.onLine) return { sent: 0 };
  running = true; let sent = 0;
  try {
    for (const r of await queued()) {
      try {
        const { queued_at, error, ...body } = r; // eslint-disable-line no-unused-vars
        await api('/field/reports', { method: 'POST', body });
        await remove(r.client_uuid); sent++;
      } catch (e) {
        if (e.status === 401 || !e.status) break;       // signed out or offline: try again later
        await mark(r, e.message);                       // server rejected it: keep it and show why
      }
    }
  } finally { running = false; }
  return { sent };
}

// Shrinks a photo on the phone before upload: longest side 1600 px, JPEG quality 0.72 (~200-400 KB).
export function compressImage(file, maxSide = 1600, quality = 0.72) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('Could not read that image')); };
    img.src = url;
  });
}
