// Persistencia local (IndexedDB) + normalización e importación de datos.
import { relocate } from './ubigeo.js';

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
  relocate(o);
  o.city = (o.city || '').trim();
  o.isDevelopment = o.isDevelopment === true || o.isDevelopment === 'true';
  o.images = Array.isArray(o.images) ? o.images : (o.images ? String(o.images).split('|') : []);
  o.history = Array.isArray(o.history) ? o.history : (o.price ? [{ t: o.scrapedAt || o.lastSeen || new Date().toISOString(), price: o.price, currency: o.currency }] : []);
  o.firstSeen = o.firstSeen || o.scrapedAt || new Date().toISOString();
  o.lastSeen = o.lastSeen || o.scrapedAt || o.firstSeen;
  // El precio vigente siempre debe figurar al final del historial (respaldos parciales o editados).
  const lastH = o.history[o.history.length - 1];
  if (o.price && (!lastH || lastH.price !== o.price || (lastH.currency && o.currency && lastH.currency !== o.currency))) o.history = [...o.history, { t: o.lastSeen, price: o.price, currency: o.currency }];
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

/**
 * Acepta: el respaldo JSON del capturador ({kind:'URBANIA_EXPORT', listings:[…]}), la base interna del
 * capturador ({listings:{id:…}}), una lista de avisos, varios respaldos en un array, o un CSV exportado.
 * Devuelve también los datos del archivo para informar qué se importó.
 */
export function parseImportText(text) {
  const t = String(text || '').replace(/^﻿/, '').trim();
  if (!t) throw new Error('el archivo está vacío');
  if (t.startsWith('{') || t.startsWith('[')) {
    let j;
    try { j = JSON.parse(t); } catch (e) { throw new Error('el JSON no es válido o está incompleto (¿se cortó la descarga?)'); }
    const listings = [], runs = [];
    let meta = null;
    const take = (obj) => {
      if (Array.isArray(obj)) {
        if (obj.length && obj.every((x) => x && typeof x === 'object' && 'listings' in x)) return obj.forEach(take);
        listings.push(...obj); return;
      }
      if (!obj || typeof obj !== 'object') return;
      if ('listings' in obj) {
        const ls = obj.listings;
        listings.push(...(Array.isArray(ls) ? ls : Object.values(ls || {})));
        if (Array.isArray(obj.runs)) runs.push(...obj.runs);
        if (!meta && (obj.kind || obj.version || obj.exportedAt)) meta = { kind: obj.kind, version: obj.version, exportedAt: obj.exportedAt };
        return;
      }
      if ('strategy' in obj && 'cards' in obj) throw new Error('este archivo es un Diagnóstico del capturador, no un respaldo. Usa «Respaldo JSON» en el panel del capturador');
      if (obj.id || obj.url) listings.push(obj);
    };
    take(j);
    const valid = listings.filter((l) => l && (l.id != null || l.posting_id != null || l.url));
    for (const l of valid) if (l.id == null && l.url) { const m = String(l.url).match(/-(\d{5,})\.html/); if (m) l.id = m[1]; }
    return { listings: valid, runs, meta };
  }
  const rows = parseCSV(t);
  return { listings: rows.map(fromCsvRow), runs: [], meta: { kind: 'CSV' } };
}

// Columnas del CSV/Excel exportado por el tablero → campos internos (para reimportarlo).
const CSV_MAP = { 'ID': 'id', 'Operación': 'operation', 'Tipo': 'propertyType', 'Título': 'title', 'Distrito': 'district', 'Provincia': 'province', 'Departamento': 'department', 'Urbanización / zona': 'neighborhood', 'Ciudad': 'city', 'Dirección': 'address', 'Precio original': 'price', 'Moneda original': 'currency', 'Área total (m²)': 'areaTotal', 'Área techada (m²)': 'areaBuilt', 'Dormitorios': 'bedrooms', 'Baños': 'bathrooms', 'Estacionamientos': 'parking', 'Antigüedad (años)': 'ageYears', 'Anunciante': 'publisher', 'Días publicado': 'postedDays', 'Latitud': 'lat', 'Longitud': 'lng', 'Primera captura': 'firstSeen', 'Última captura': 'lastSeen', 'URL': 'url' };
function fromCsvRow(r) {
  const o = {};
  for (const [k, v] of Object.entries(r)) { const f = CSV_MAP[k] || k; if (v !== '' && v != null) o[f] = v; }
  if (o.operation) o.operation = String(o.operation).toLowerCase();
  if (o.propertyType) o.propertyType = String(o.propertyType).toLowerCase();
  if (o.Proyecto) o.isDevelopment = o.Proyecto === 'Sí';
  return o;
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
