// Exportaciones: Excel multi-hoja, CSV, JSON, PDF (impresión), PNG de gráficos y resumen para WhatsApp.
import { state, price, ppm2, area, maint, stats, fmtMoney, fmtNum, fmtPct, findDeals } from './analytics.js';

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

export function rowsFor(listings) {
  const c = state.currency;
  return listings.map((l) => ({
    ID: l.id,
    Operación: l.operation,
    Tipo: l.propertyType,
    Título: l.title,
    Distrito: l.district,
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
    URL: l.url,
  }));
}
const round = (v) => (v == null ? null : Math.round(v));

function csv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const esc = (v) => { if (v == null) return ''; const s = String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((k) => esc(r[k])).join(','))].join('\n');
}

export function exportCSV(listings) {
  download(`urbania-inventario-${stamp()}.csv`, csv(rowsFor(listings)), 'text/csv;charset=utf-8');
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

export async function exportXLSX(listings, universe, thr) {
  await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
  const XLSX = window.XLSX;
  const c = state.currency;
  const wb = XLSX.utils.book_new();
  const add = (name, rows, widths) => {
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Nota: 'Sin datos' }]);
    if (widths) ws['!cols'] = widths.map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  const ppAll = stats(listings.map(ppm2)), prAll = stats(listings.map(price));
  add('Resumen', [
    { Métrica: 'Avisos analizados', Valor: listings.length },
    { Métrica: `Precio mediano (${c})`, Valor: round(prAll.median) },
    { Métrica: `Precio/m² mediano (${c})`, Valor: round(ppAll.median) },
    { Métrica: `Precio/m² P25 (${c})`, Valor: round(ppAll.p25) },
    { Métrica: `Precio/m² P75 (${c})`, Valor: round(ppAll.p75) },
    { Métrica: 'Área mediana (m²)', Valor: round(stats(listings.map(area)).median) },
    { Métrica: 'Tipo de cambio usado (PEN/USD)', Valor: state.fx },
    { Métrica: 'Generado', Valor: new Date().toLocaleString('es-PE') },
  ], [36, 18]);
  add('Inventario', rowsFor(listings), [12, 10, 14, 40, 18, 10, 30, 14, 8, 14, 10, 10, 10, 14, 8, 8, 8, 10, 14, 24, 10, 8, 10, 10, 22, 22, 10, 50]);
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

export function whatsappSummary(listings, universe, thr, filtersLabel) {
  const pp = stats(listings.map(ppm2)), pr = stats(listings.map(price)), ar = stats(listings.map(area));
  const deals = findDeals(listings, universe, thr).slice(0, 3);
  const top = districtSummary(listings).filter((d) => d.ppm2Median).slice(0, 5);
  const lines = [
    `🏙️ *Radar de mercado · ${new Date().toLocaleDateString('es-PE')}*`,
    filtersLabel ? `_${filtersLabel}_` : null,
    '',
    `📦 Avisos analizados: *${fmtNum(listings.length)}*`,
    `💰 Precio mediano: *${fmtMoney(pr.median)}*`,
    `📐 Precio/m² mediano: *${fmtMoney(pp.median)}* (rango típico ${fmtMoney(pp.p25)} – ${fmtMoney(pp.p75)})`,
    `🏠 Área mediana: *${fmtNum(ar.median)} m²*`,
    '',
    '*Precio/m² por distrito*',
    ...top.map((d) => `• ${d.district}: ${fmtMoney(d.ppm2Median)} (${d.n} avisos)`),
  ];
  if (deals.length) {
    lines.push('', '*🎯 Oportunidades destacadas*');
    for (const { l, diff } of deals) lines.push(`• ${l.title} — ${fmtMoney(price(l))} (${fmtPct(diff)} vs. mercado)\n  ${l.url}`);
  }
  return lines.filter((x) => x !== null).join('\n');
}
