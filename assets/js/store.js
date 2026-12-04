// Persistencia local (IndexedDB) + normalización e importación de datos.

const DB_NAME = 'urbania-intelligence';
const STORE = 'kv';

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function kvGet(key) {
  const db = await idb();
  return new Promise((res, rej) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function kvSet(key, val) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(val, key);
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
}

export async function loadDataset() {
  return (await kvGet('dataset')) || { listings: [], runs: [], demo: false, updatedAt: null };
}
export async function saveDataset(ds) {
  ds.updatedAt = new Date().toISOString();
  await kvSet('dataset', ds);
}

const NUM_FIELDS = ['price', 'maintenance', 'areaTotal', 'areaBuilt', 'bedrooms', 'bathrooms', 'halfBathrooms', 'parking', 'ageYears', 'lat', 'lng', 'postedDays', 'imageCount', 'views', 'floor', 'rooms'];

/** Asegura tipos y campos consistentes para un aviso venga de donde venga. */
export function normalize(l) {
  const o = { ...l };
  o.id = String(o.id ?? o.posting_id ?? '');
  for (const f of NUM_FIELDS) {
    if (o[f] === '' || o[f] == null) { o[f] = null; continue; }
    const n = typeof o[f] === 'number' ? o[f] : parseFloat(String(o[f]).replace(/,/g, ''));
    o[f] = Number.isFinite(n) ? n : null;
  }
  o.currency = o.currency ? (/usd|\$/i.test(o.currency) && !/s\//i.test(o.currency) ? 'USD' : 'PEN') : null;
  o.operation = (o.operation || '').toLowerCase() || null;
  o.propertyType = (o.propertyType || '').toLowerCase() || null;
  o.district = (o.district || '').trim();
  o.city = (o.city || '').trim();
  o.isDevelopment = o.isDevelopment === true || o.isDevelopment === 'true';
  o.images = Array.isArray(o.images) ? o.images : (o.images ? String(o.images).split('|') : []);
  o.history = Array.isArray(o.history) ? o.history : (o.price ? [{ t: o.scrapedAt || o.lastSeen || new Date().toISOString(), price: o.price, currency: o.currency }] : []);
  o.firstSeen = o.firstSeen || o.scrapedAt || new Date().toISOString();
  o.lastSeen = o.lastSeen || o.scrapedAt || o.firstSeen;
  return o;
}

/** Combina avisos entrantes con los existentes, acumulando historial de precios. */
export function mergeInto(ds, incoming, { replace = false } = {}) {
  const map = new Map(replace ? [] : ds.listings.map((l) => [l.id, l]));
  let added = 0, updated = 0, priceChanges = 0;
  for (const raw of incoming) {
    const l = normalize(raw);
    if (!l.id) continue;
    const prev = map.get(l.id);
    if (!prev) { map.set(l.id, l); added++; continue; }
    const merged = { ...prev };
    for (const [k, v] of Object.entries(l)) {
      if (k === 'history' || k === 'firstSeen') continue;
      if (v != null && v !== '' && !(Array.isArray(v) && !v.length)) merged[k] = v;
    }
    // Une historiales (por timestamp) y detecta cambios
    const hist = [...(prev.history || []), ...(l.history || [])]
      .filter((h) => h && h.price)
      .sort((a, b) => String(a.t).localeCompare(String(b.t)));
    const compact = [];
    for (const h of hist) {
      const last = compact[compact.length - 1];
      if (!last || last.price !== h.price || last.currency !== h.currency) compact.push(h);
    }
    if (compact.length > (prev.history || []).length && (prev.history || []).length) priceChanges++;
    merged.history = compact;
    merged.firstSeen = [prev.firstSeen, l.firstSeen].filter(Boolean).sort()[0];
    merged.lastSeen = [prev.lastSeen, l.lastSeen].filter(Boolean).sort().pop();
    map.set(l.id, merged);
    updated++;
  }
  ds.listings = Array.from(map.values());
  return { added, updated, priceChanges, total: ds.listings.length };
}

/** Acepta el payload del userscript, un array, o {listings:[]} */
export function parseImportText(text) {
  const t = text.trim();
  if (!t) throw new Error('Contenido vacío');
  if (t.startsWith('{') || t.startsWith('[')) {
    const j = JSON.parse(t);
    const listings = Array.isArray(j) ? j : j.listings || (j.listings && Object.values(j.listings)) || [];
    return { listings: Array.isArray(listings) ? listings : Object.values(listings), runs: j.runs || [] };
  }
  return { listings: parseCSV(t), runs: [] };
}

export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((x) => x !== ''));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i]])));
}
