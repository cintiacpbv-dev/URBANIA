// Exportaciones: Excel multi-hoja, CSV, JSON, PDF (impresión), PNG de gráficos y resumen para WhatsApp.
import { state, price, ppm2, area, maint, stats, fmtMoney, fmtNum, fmtPct, findDeals, classify, rentalYield } from './analytics.js';

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

export function download(name, data, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

function loadScript(src) {
  return new Promise((res, rej) => {
    if ([...document.scripts].some((s) => s.src === src)) return res();
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('No se pudo cargar ' + src));
    document.head.appendChild(s);
  });
}

export function rowsFor(listings, cls = new Map()) {
  const c = state.currency;
  return listings.map((l) => { const k = cls.get(l.id) || {}; return {
    ID: l.id,
    Operación: l.operation,
    Tipo: l.propertyType,
    Título: l.title,
    Distrito: l.district,
    Provincia: l.province || null,
    Departamento: l.department || null,
    'Urbanización / zona': l.neighborhood || null,
    Ciudad: l.city,
    Dirección: l.address,
    'Precio original': l.price,
    'Moneda original': l.currency,
    [`Precio (${c})`]: round(price(l)),
    'Área (m²)': area(l),
    'Área total (m²)': l.areaTotal,
    'Área techada (m²)': l.areaBuilt,
    [`Precio/m² (${c})`]: round(ppm2(l)),
    Dormitorios: l.bedrooms,
    Baños: l.bathrooms,
    Estacionamientos: l.parking,
    'Antigüedad (años)': l.ageYears,
    [`Mantenimiento (${c})`]: round(maint(l)),
    Anunciante: l.publisher,
    'Días publicado': l.postedDays,
    Proyecto: l.isDevelopment ? 'Sí' : 'No',
    Latitud: l.lat,
    Longitud: l.lng,
    'Primera captura': l.firstSeen,
    'Última captura': l.lastSeen,
    'Cambios de precio': Math.max(0, (l.history || []).length - 1),
    'Posición vs. mercado': k.position || null,
    'Dif. vs. comparables %': k.diff == null ? null : +(k.diff * 100).toFixed(1),
    'Segmento de precio': k.tier || null,
    'Tamaño': k.size || null,
    'Antigüedad del aviso': k.freshness || null,
    URL: l.url,
  }; });
}
const round = (v) => (v == null ? null : Math.round(v));

function csv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const esc = (v) => { if (v == null) return ''; const s = String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((k) => esc(r[k])).join(','))].join('\n');
}

export function exportCSV(listings, cls) {
  download(`urbania-inventario-${stamp()}.csv`, csv(rowsFor(listings, cls)), 'text/csv;charset=utf-8');
}
export function exportJSON(ds, listings) {
  const payload = { kind: 'URBANIA_EXPORT', exportedAt: new Date().toISOString(), currency: state.currency, fx: state.fx, listings, runs: ds.runs || [] };
  download(`urbania-${stamp()}.json`, JSON.stringify(payload, null, 1), 'application/json');
}

export function districtSummary(listings) {
  const m = new Map();
  for (const l of listings) { const k = l.district || '—'; if (!m.has(k)) m.set(k, []); m.get(k).push(l); }
  return [...m.entries()].map(([d, arr]) => {
    const pp = stats(arr.map(ppm2)), pr = stats(arr.map(price)), ar = stats(arr.map(area));
    return { district: d, n: arr.length, priceMedian: pr.median, ppm2Median: pp.median, ppm2P25: pp.p25, ppm2P75: pp.p75, areaMedian: ar.median, share: arr.length / listings.length };
  }).sort((a, b) => b.n - a.n);
}

const XLSX_SRC = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
/** Hoja con autofiltro en cada encabezado (las flechas de filtro de Excel) y anchos de columna. */
function sheet(XLSX, rows, widths) {
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Nota: 'Sin datos' }]);
  if (rows.length && ws['!ref']) ws['!autofilter'] = { ref: ws['!ref'] };
  const keys = Object.keys(rows[0] || { Nota: '' });
  ws['!cols'] = keys.map((k, i) => ({ wch: (widths && widths[i]) || Math.min(48, Math.max(10, k.length + 2, ...rows.slice(0, 200).map((r) => String(r[k] ?? '').length + 1))) }));
  return ws;
}

/** Exporta la vista de la base de datos (columnas visibles, filas filtradas y en el orden mostrado). */
export async function exportGridView(kind, cols, shown, label) {
  const rows = shown.map((r) => Object.fromEntries(cols.map((c) => [c.label, r.v[c.key] ?? null]).concat([['URL', r.l.url || null]])));
  if (kind === 'csv') return download(`urbania-base-${stamp()}.csv`, csv(rows), 'text/csv;charset=utf-8');
  await loadScript(XLSX_SRC);
  const XLSX = window.XLSX;
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, rows), 'Base filtrada');
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, [{ Campo: 'Generado', Valor: new Date().toLocaleString('es-PE') }, { Campo: 'Avisos', Valor: rows.length }, { Campo: 'Filtros', Valor: label || 'Sin filtros' }, { Campo: 'Moneda / T.C.', Valor: `${state.currency} · ${state.fx}` }], [16, 80]), 'Info');
  XLSX.writeFile(wb, `urbania-base-${stamp()}.xlsx`);
}

/**
 * Excel consolidado: toda la base capturada (todas las operaciones) más hojas de análisis
 * sobre la vista filtrada. Todas las hojas llevan autofiltro en los encabezados.
 */
export async function exportXLSX(listings, universe, thr, cls = classify(universe), all = listings, clsAll = cls) {
  await loadScript(XLSX_SRC);
  const XLSX = window.XLSX;
  const c = state.currency;
  const wb = XLSX.utils.book_new();
  const add = (name, rows, widths) => XLSX.utils.book_append_sheet(wb, sheet(XLSX, rows, widths), name);
  const ppAll = stats(listings.map(ppm2)), prAll = stats(listings.map(price));
  add('Resumen', [
    { Métrica: 'Avisos en la base consolidada', Valor: all.length },
    { Métrica: 'Avisos en la vista analizada', Valor: listings.length },
    { Métrica: `Precio mediano (${c})`, Valor: round(prAll.median) },
    { Métrica: `Precio/m² mediano (${c})`, Valor: round(ppAll.median) },
    { Métrica: `Precio/m² P25 (${c})`, Valor: round(ppAll.p25) },
    { Métrica: `Precio/m² P75 (${c})`, Valor: round(ppAll.p75) },
    { Métrica: 'Área mediana (m²)', Valor: round(stats(listings.map(area)).median) },
    { Métrica: 'Tipo de cambio usado (PEN/USD)', Valor: state.fx },
    { Métrica: 'Generado', Valor: new Date().toLocaleString('es-PE') },
  ], [36, 18]);
  add('Base consolidada', rowsFor(all, clsAll));
  if (listings.length !== all.length) add('Vista filtrada', rowsFor(listings, cls));
  const yRows = (arr, level) => arr.map((y) => ({
    Nivel: level, Grupo: y.key, [`Venta ${c}/m² (mediana)`]: round(y.saleM2), 'Avisos venta': y.nSale,
    [`Alquiler ${c}/m²/mes (mediana)`]: y.rentM2 == null ? null : +y.rentM2.toFixed(2), 'Avisos alquiler': y.nRent,
    'Rentabilidad bruta anual %': y.yield == null ? null : +(y.yield * 100).toFixed(2), 'Años para recuperar': y.years == null ? null : +y.years.toFixed(1),
  }));
  add('Rentabilidad', [
    ...yRows(rentalYield(all), 'Distrito'),
    ...yRows(rentalYield(all, (l) => (l.district && l.propertyType ? `${l.district} · ${l.propertyType}` : null)), 'Distrito y tipo'),
  ]);
  // Hoja de clasificación: conteos por cada dimensión
  const dims = [['Posición vs. mercado', 'position'], ['Segmento de precio', 'tier'], ['Tamaño', 'size'], ['Antigüedad del aviso', 'freshness'], ['Dormitorios', 'beds']];
  const classRows = [];
  for (const [name, key] of dims) {
    const m = new Map();
    for (const l of listings) { const v = (cls.get(l.id) || {})[key] || 'Sin dato'; if (!m.has(v)) m.set(v, []); m.get(v).push(l); }
    for (const [v, arr] of [...m.entries()].sort((a, b) => b[1].length - a[1].length)) {
      classRows.push({ Dimensión: name, Categoría: v, Avisos: arr.length, 'Participación %': +(arr.length / listings.length * 100).toFixed(1), [`Precio mediano (${c})`]: round(stats(arr.map(price)).median), [`Precio/m² mediano (${c})`]: round(stats(arr.map(ppm2)).median) });
    }
  }
  add('Clasificación', classRows, [22, 22, 10, 14, 18, 20]);
  const matrix = new Map();
  for (const l of listings) { const k = `${l.operation || '—'}|${l.propertyType || '—'}`; if (!matrix.has(k)) matrix.set(k, []); matrix.get(k).push(l); }
  add('Tipo x operación', [...matrix.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, arr]) => ({
    Operación: k.split('|')[0], Tipo: k.split('|')[1], Avisos: arr.length,
    [`Precio mediano (${c})`]: round(stats(arr.map(price)).median), [`Precio/m² mediano (${c})`]: round(stats(arr.map(ppm2)).median), 'Área mediana m²': round(stats(arr.map(area)).median),
  })), [12, 18, 10, 18, 20, 14]);
  add('Distritos', districtSummary(listings).map((d) => ({
    Distrito: d.district, Avisos: d.n, 'Participación %': +(d.share * 100).toFixed(1),
    [`Precio mediano (${c})`]: round(d.priceMedian), [`Precio/m² mediano (${c})`]: round(d.ppm2Median),
    [`P25 (${c}/m²)`]: round(d.ppm2P25), [`P75 (${c}/m²)`]: round(d.ppm2P75), 'Área mediana m²': round(d.areaMedian),
  })), [24, 8, 14, 18, 20, 14, 14, 14]);
  add('Oportunidades', findDeals(listings, universe, thr).map(({ l, diff, median, n }) => ({
    Distrito: l.district, Título: l.title, [`Precio (${c})`]: round(price(l)), 'Área m²': area(l),
    [`Precio/m² (${c})`]: round(ppm2(l)), [`Mediana comparables (${c}/m²)`]: round(median), 'Comparables': n,
    'Bajo mercado %': +(diff * 100).toFixed(1), URL: l.url,
  })), [18, 40, 14, 8, 14, 22, 10, 12, 50]);
  XLSX.writeFile(wb, `urbania-reporte-${stamp()}.xlsx`);
}

export function exportPNGs(charts) {
  let i = 0;
  for (const [name, ch] of Object.entries(charts)) {
    if (!ch) continue;
    setTimeout(() => {
      const a = document.createElement('a');
      a.href = ch.toBase64Image('image/png', 1); a.download = `urbania-${name}-${stamp()}.png`; a.click();
    }, i++ * 350);
  }
}

export function clientSummary(listings, universe, thr, filtersLabel) {
  const pp = stats(listings.map(ppm2)), pr = stats(listings.map(price)), ar = stats(listings.map(area));
  const deals = findDeals(listings, universe, thr).slice(0, 3);
  const top = districtSummary(listings).filter((d) => d.ppm2Median).slice(0, 6);
  const lines = [
    `Resumen de mercado – ${new Date().toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    filtersLabel || null,
    '',
    `Avisos analizados: ${fmtNum(listings.length)}`,
    `Precio mediano: ${fmtMoney(pr.median)}`,
    `Precio por m² (mediana): ${fmtMoney(pp.median)} — rango típico ${fmtMoney(pp.p25)} a ${fmtMoney(pp.p75)}`,
    `Área mediana: ${fmtNum(ar.median)} m²`,
    '',
    'Precio por m² según distrito:',
    ...top.map((d) => `- ${d.district}: ${fmtMoney(d.ppm2Median)} (${d.n} avisos)`),
  ];
  if (deals.length) {
    lines.push('', 'Inmuebles por debajo del valor de mercado:');
    for (const { l, diff } of deals) lines.push(`- ${l.title}: ${fmtMoney(price(l))} (${fmtPct(diff)} frente a comparables)${l.url ? `\n  ${l.url}` : ''}`);
  }
  lines.push('', 'Fuente: avisos publicados en urbania.pe. Valores de oferta, referenciales.');
  return lines.filter((x) => x !== null).join('\n');
}
