// Urbania Intelligence · lógica del dashboard
import { loadDataset, saveDataset, mergeInto, parseImportText } from './store.js';
import {
  state, price, ppm2, area, maint, stats, comparableMedians, groupKey, findDeals, priceMoves, valuate, topCounts,
  fmtMoney, fmtNum, fmtPct,
} from './analytics.js';
import { exportCSV, exportJSON, exportXLSX, exportPNGs, whatsappSummary, districtSummary } from './exporters.js';
import { makeDemo } from './demo.js';
import * as SB from './supabase.js';

/* ------------------------------------------------------------------ estado */
let ds = { listings: [], runs: [] };
let view = [];            // avisos filtrados
let universe = [];        // avisos de la operación activa (base para comparables)
const charts = {};
let map, mapLayer, tileLayer;
const F = { operation: null, type: '', districts: null, pmin: null, pmax: null, amin: null, amax: null, beds: new Set(), text: '' };
const T = { sort: 'ppm2', dir: 1, page: 0, size: 25 };
const D = { sort: 'n', dir: -1 };
const selected = new Set();
const seenBatches = new Set();

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');

function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), ms);
}

/* ------------------------------------------------------------------ arranque */
async function init() {
  state.fx = +localStorage.getItem('ui-fx') || 3.75;
  state.currency = localStorage.getItem('ui-cur') || 'USD';
  $('#fx').value = state.fx;
  $$('.topbar [data-cur]').forEach((b) => b.classList.toggle('on', b.dataset.cur === state.currency));

  ds = await loadDataset();
  bindUI();
  listenForUserscript();
  refreshSupabaseDot();
  if (location.hash === '#import') toast('🛰️ Esperando datos desde urbania.pe…', 6000);
  render();
}

function render() {
  const has = ds.listings.length > 0;
  $('#empty').hidden = has;
  $('#app').hidden = !has;
  $('#exportOrb').hidden = !has;
  $('#demoBanner').hidden = !ds.demo;
  if (!has) { $('#datasetInfo').textContent = 'Sin datos todavía'; return; }
  const last = ds.listings.reduce((m, l) => (l.lastSeen > m ? l.lastSeen : m), '');
  $('#datasetInfo').textContent = `${fmtNum(ds.listings.length)} avisos · última captura ${last ? new Date(last).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}`;
  if (!F.operation) {
    const ops = topCounts(ds.listings, (l) => l.operation, 3);
    F.operation = ops.length ? ops[0][0] : 'all';
  }
  buildFilterOptions();
  applyFilters();
}

/* ------------------------------------------------------------------ filtros */
function buildFilterOptions() {
  $$('#fOperation button').forEach((b) => b.classList.toggle('on', b.dataset.v === F.operation));
  const opPool = ds.listings.filter((l) => F.operation === 'all' || l.operation === F.operation);
  const types = topCounts(opPool, (l) => l.propertyType, 50);
  $('#fType').innerHTML = '<option value="">Todos los tipos</option>' + types.map(([t, n]) => `<option value="${esc(t)}" ${t === F.type ? 'selected' : ''}>${esc(cap(t))} (${n})</option>`).join('');
  const dists = topCounts(opPool, (l) => l.district, 500);
  const q = $('#fDistrictSearch').value.toLowerCase();
  $('#fDistrictList').innerHTML = dists.filter(([d]) => d.toLowerCase().includes(q)).map(([d, n]) =>
    `<label><input type="checkbox" value="${esc(d)}" ${!F.districts || F.districts.has(d) ? 'checked' : ''}/> ${esc(d)} <small>${n}</small></label>`).join('');
  $('#fDistrictBtn').textContent = !F.districts ? 'Todos los distritos ▾' : F.districts.size === 1 ? `${[...F.districts][0]} ▾` : `${F.districts.size} distritos ▾`;
  $$('#fBeds button').forEach((b) => b.classList.toggle('on', F.beds.has(b.dataset.v)));
}
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '—');

function applyFilters() {
  universe = ds.listings.filter((l) => F.operation === 'all' || l.operation === F.operation);
  const txt = F.text.toLowerCase();
  view = universe.filter((l) => {
    if (F.type && l.propertyType !== F.type) return false;
    if (F.districts && !F.districts.has(l.district)) return false;
    const p = price(l), a = area(l);
    if (F.pmin != null && !(p >= F.pmin)) return false;
    if (F.pmax != null && !(p <= F.pmax)) return false;
    if (F.amin != null && !(a >= F.amin)) return false;
    if (F.amax != null && !(a <= F.amax)) return false;
    if (F.beds.size) {
      const b = l.bedrooms; if (b == null) return false;
      if (!F.beds.has(String(Math.min(b, 4)))) return false;
    }
    if (txt && !`${l.title} ${l.address} ${l.district} ${l.publisher} ${l.description || ''}`.toLowerCase().includes(txt)) return false;
    return true;
  });
  T.page = 0;
  renderAll();
}

function filtersLabel() {
  const parts = [];
  parts.push(F.operation === 'all' ? 'Venta y alquiler' : cap(F.operation));
  if (F.type) parts.push(cap(F.type));
  if (F.districts) parts.push([...F.districts].slice(0, 3).join(', ') + (F.districts.size > 3 ? '…' : ''));
  if (F.beds.size) parts.push([...F.beds].join('/') + ' dorm.');
  return parts.join(' · ') + ` · ${state.currency === 'USD' ? 'US$' : 'S/'} (TC ${state.fx})`;
}

/* ------------------------------------------------------------------ render general */
function renderAll() {
  renderKPIs();
  renderCharts();
  renderMap();
  renderDistrictTable();
  renderDeals();
  renderValuatorOptions();
  renderMoves();
  renderTable();
}

function renderKPIs() {
  const pr = stats(view.map(price)), pp = stats(view.map(ppm2)), ar = stats(view.map(area)), mt = stats(view.map(maint));
  const days = stats(view.map((l) => l.postedDays));
  const deals = findDeals(view, universe, dealThr());
  const moves = priceMoves(view);
  const drops = moves.filter((m) => m.diff < 0);
  const geo = view.filter((l) => l.lat).length;
  const tiles = [
    ['📦', 'Inventario', fmtNum(view.length), `${fmtNum(new Set(view.map((l) => l.district)).size)} distritos · ${fmtNum(geo)} geolocalizados`],
    ['💰', 'Precio mediano', fmtMoney(pr.median, undefined, true), `P25 ${fmtMoney(pr.p25, undefined, true)} · P75 ${fmtMoney(pr.p75, undefined, true)}`],
    ['📐', 'Precio / m² mediano', fmtMoney(pp.median), `Rango típico ${fmtMoney(pp.p25)} – ${fmtMoney(pp.p75)}`],
    ['🏠', 'Área mediana', pp.n ? `${fmtNum(ar.median)} m²` : '–', `${fmtNum(ar.n)} avisos con área`],
    ['🧾', 'Mantenimiento mediano', fmtMoney(mt.median), mt.n ? `${fmtNum(mt.n)} avisos lo informan` : 'No informado'],
    ['🎯', 'Oportunidades', fmtNum(deals.length), `≥ ${Math.round(dealThr() * 100)}% bajo mediana de comparables`],
    ['💸', 'Bajadas de precio', fmtNum(drops.length), drops.length ? `Mediana ${fmtPct(stats(drops.map((d) => d.diff)).median, 1)}` : 'Requiere varias capturas'],
    ['⏱️', 'Días publicado (mediana)', days.n ? fmtNum(days.median) : '–', days.n ? `${fmtNum(view.filter((l) => l.postedDays > 90).length)} avisos con +90 días` : 'No informado'],
  ];
  $('#kpis').innerHTML = tiles.map(([i, l, v, s]) => `<div class="kpi"><div class="lbl">${i} ${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');
  $('#tblInfo').textContent = `${fmtNum(view.length)} avisos · ${filtersLabel()}`;
}

/* ------------------------------------------------------------------ gráficos */
function chartBase() {
  Chart.defaults.font.family = css('--font') || 'system-ui';
  Chart.defaults.font.size = 12;
  Chart.defaults.color = css('--text-secondary');
  Chart.defaults.borderColor = css('--grid');
  return {
    responsive: true, maintainAspectRatio: false, animation: { duration: 450 },
    plugins: {
      legend: { display: false },
      tooltip: { backgroundColor: css('--surface-2'), titleColor: css('--text-primary'), bodyColor: css('--text-primary'), borderColor: css('--border'), borderWidth: 1, padding: 10, cornerRadius: 10, displayColors: false },
    },
  };
}
function mk(id, cfg) {
  if (charts[id]) charts[id].destroy();
  charts[id] = new Chart(document.getElementById(id), cfg);
  return charts[id];
}
const axis = (title, extra = {}) => ({ title: { display: !!title, text: title, color: css('--text-secondary') }, grid: { color: css('--grid') }, border: { color: css('--axis') }, ...extra });
const money = (v) => fmtMoney(v, undefined, true);

const whiskerPlugin = {
  id: 'whisker',
  afterDatasetsDraw(chart) {
    const w = chart.options.plugins.whisker; if (!w) return;
    const { ctx, scales: { x, y } } = chart;
    ctx.save(); ctx.strokeStyle = w.color; ctx.lineWidth = 1.5;
    w.data.forEach((d, i) => {
      if (d.p25 == null) return;
      const yy = y.getPixelForValue(i);
      ctx.beginPath(); ctx.moveTo(x.getPixelForValue(d.p25), yy); ctx.lineTo(x.getPixelForValue(d.p75), yy); ctx.stroke();
      for (const v of [d.p25, d.p75]) { ctx.beginPath(); ctx.moveTo(x.getPixelForValue(v), yy - 5); ctx.lineTo(x.getPixelForValue(v), yy + 5); ctx.stroke(); }
    });
    ctx.restore();
  },
};

function renderCharts() {
  const base = chartBase();
  const s1 = css('--series-1'), good = css('--good');

  // 1) Distritos
  const ds1 = districtSummary(view).filter((d) => d.ppm2Median && d.n >= 2).slice(0, 18).sort((a, b) => b.ppm2Median - a.ppm2Median);
  mk('cDistrict', {
    type: 'bar',
    data: { labels: ds1.map((d) => d.district), datasets: [{ data: ds1.map((d) => d.ppm2Median), backgroundColor: s1, borderRadius: 4, borderSkipped: 'start', barPercentage: 0.62, categoryPercentage: 0.9 }] },
    options: {
      ...base, indexAxis: 'y',
      plugins: {
        ...base.plugins,
        whisker: { data: ds1.map((d) => ({ p25: d.ppm2P25, p75: d.ppm2P75 })), color: css('--text-secondary') },
        tooltip: { ...base.plugins.tooltip, callbacks: { label: (c) => { const d = ds1[c.dataIndex]; return [`Mediana: ${fmtMoney(d.ppm2Median)}/m²`, `P25–P75: ${fmtMoney(d.ppm2P25)} – ${fmtMoney(d.ppm2P75)}`, `${d.n} avisos · precio mediano ${fmtMoney(d.priceMedian, undefined, true)}`]; } } },
      },
      scales: { x: axis(`${state.currency === 'USD' ? 'US$' : 'S/'} por m²`, { ticks: { callback: money } }), y: axis('', { grid: { display: false } }) },
      onClick: (_, els) => { if (!els.length) return; F.districts = new Set([ds1[els[0].index].district]); buildFilterOptions(); applyFilters(); toast(`Filtrado: ${ds1[els[0].index].district}`); },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
    },
    plugins: [whiskerPlugin],
  });

  // 2) Histograma precio/m²
  const vals = view.map(ppm2).filter(Number.isFinite).sort((a, b) => a - b);
  if (vals.length) {
    const lo = vals[Math.floor(vals.length * 0.02)], hi = vals[Math.ceil(vals.length * 0.98) - 1] || vals[vals.length - 1];
    const bins = 18, step = (hi - lo) / bins || 1;
    const counts = Array(bins).fill(0);
    vals.forEach((v) => { if (v >= lo && v <= hi) counts[Math.min(bins - 1, Math.floor((v - lo) / step))]++; });
    const med = stats(vals).median;
    $('#histNote').textContent = `Avisos por tramo · mediana ${fmtMoney(med)}/m² · se omiten extremos (2%)`;
    mk('cHist', {
      type: 'bar',
      data: { labels: counts.map((_, i) => lo + step * (i + 0.5)), datasets: [{ data: counts, backgroundColor: counts.map((_, i) => (lo + step * i <= med && med < lo + step * (i + 1) ? css('--series-7') : s1)), borderRadius: 4, borderSkipped: 'start', barPercentage: 1, categoryPercentage: 0.92 }] },
      options: {
        ...base,
        plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { title: (c) => `${fmtMoney(lo + step * c[0].dataIndex)} – ${fmtMoney(lo + step * (c[0].dataIndex + 1))} /m²`, label: (c) => `${c.raw} avisos` } } },
        scales: { x: axis('', { grid: { display: false }, ticks: { callback: function (v, i) { return i % 3 === 0 ? money(this.getLabelForValue(v)) : ''; }, maxRotation: 0 } }), y: axis('Avisos', { beginAtZero: true, ticks: { precision: 0 } }) },
      },
    });
  } else destroy('cHist');

  // 3) Dispersión área vs precio
  const dealIds = new Set(findDeals(view, universe, dealThr()).map((d) => d.l.id));
  const pts = view.filter((l) => price(l) && area(l));
  const pA = stats(pts.map(area)), pP = stats(pts.map(price));
  const capA = pA.p75 + (pA.p75 - pA.p25) * 4, capP = pP.p75 + (pP.p75 - pP.p25) * 4;
  const inRange = pts.filter((l) => area(l) <= capA && price(l) <= capP);
  const toPt = (l) => ({ x: area(l), y: price(l), l });
  mk('cScatter', {
    type: 'scatter',
    data: {
      datasets: [
        { label: 'Avisos', data: inRange.filter((l) => !dealIds.has(l.id)).map(toPt), backgroundColor: s1 + 'aa', borderColor: css('--surface-1'), borderWidth: 1, pointRadius: 4.5, pointHoverRadius: 7 },
        { label: 'Oportunidad', data: inRange.filter((l) => dealIds.has(l.id)).map(toPt), backgroundColor: good, borderColor: css('--surface-1'), borderWidth: 2, pointRadius: 6, pointHoverRadius: 8, pointStyle: 'rectRot' },
      ],
    },
    options: {
      ...base,
      plugins: {
        ...base.plugins,
        legend: { display: true, position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8, color: css('--text-primary') } },
        tooltip: { ...base.plugins.tooltip, callbacks: { title: (c) => c[0].raw.l.title, label: (c) => { const l = c.raw.l; return [`${fmtMoney(price(l))} · ${fmtNum(area(l))} m² · ${fmtMoney(ppm2(l))}/m²`, `${l.district}${l.bedrooms != null ? ` · ${l.bedrooms} dorm.` : ''}`]; } } },
      },
      scales: { x: axis('Área (m²)', { beginAtZero: true }), y: axis('Precio', { ticks: { callback: money } }) },
      onClick: (_, els) => { if (els.length) { const l = charts.cScatter.data.datasets[els[0].datasetIndex].data[els[0].index].l; window.open(safeUrl(l.url), '_blank', 'noopener'); } },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
    },
  });

  // 4) Dormitorios
  const bedLabels = ['Estudio', '1', '2', '3', '4', '5+'];
  const bedCounts = bedLabels.map(() => 0);
  view.forEach((l) => { if (l.bedrooms == null) return; bedCounts[Math.min(5, l.bedrooms)]++; });
  const bedMed = bedLabels.map((_, i) => stats(view.filter((l) => l.bedrooms != null && Math.min(5, l.bedrooms) === i).map(price)).median);
  mk('cBeds', {
    type: 'bar',
    data: { labels: bedLabels, datasets: [{ data: bedCounts, backgroundColor: s1, borderRadius: 4, borderSkipped: 'start', barPercentage: 0.6 }] },
    options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: (c) => [`${c.raw} avisos`, `Precio mediano ${fmtMoney(bedMed[c.dataIndex], undefined, true)}`] } } }, scales: { x: axis('Dormitorios', { grid: { display: false } }), y: axis('', { beginAtZero: true, ticks: { precision: 0 } }) } },
  });

  // 5) Tipo
  hbar('cType', topCounts(view, (l) => cap(l.propertyType), 8), base, s1);
  // 6) Anunciantes
  hbar('cPublisher', topCounts(view, (l) => l.publisher, 8), base, s1, true);

  // 7) Antigüedad del aviso
  const ageBins = [['0–7', 0, 7], ['8–30', 8, 30], ['31–90', 31, 90], ['91–180', 91, 180], ['180+', 181, 1e9]];
  const ageC = ageBins.map(([, a, b]) => view.filter((l) => l.postedDays != null && l.postedDays >= a && l.postedDays <= b).length);
  mk('cAge', {
    type: 'bar',
    data: { labels: ageBins.map((b) => b[0]), datasets: [{ data: ageC, backgroundColor: [css('--seq-2'), css('--seq-3'), css('--series-1'), css('--seq-4'), css('--seq-5')], borderRadius: 4, borderSkipped: 'start', barPercentage: 0.6 }] },
    options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: (c) => `${c.raw} avisos` } } }, scales: { x: axis('Días publicado', { grid: { display: false } }), y: axis('', { beginAtZero: true, ticks: { precision: 0 } }) } },
  });
}
function destroy(id) { if (charts[id]) { charts[id].destroy(); delete charts[id]; } }

function hbar(id, entries, base, color, share = false) {
  const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
  mk(id, {
    type: 'bar',
    data: { labels: entries.map(([k]) => (k.length > 26 ? k.slice(0, 25) + '…' : k)), datasets: [{ data: entries.map(([, v]) => v), backgroundColor: entries.map(([k]) => (k === 'Otros' ? css('--axis') : color)), borderRadius: 4, borderSkipped: 'start', barPercentage: 0.7 }] },
    options: {
      ...base, indexAxis: 'y',
      plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { title: (c) => entries[c[0].dataIndex][0], label: (c) => `${c.raw} avisos${share ? ` · ${(c.raw / total * 100).toFixed(1)}% del inventario` : ''}` } } },
      scales: { x: axis('', { beginAtZero: true, ticks: { precision: 0 } }), y: axis('', { grid: { display: false } }) },
    },
  });
}

/* ------------------------------------------------------------------ mapa */
function renderMap() {
  const pts = view.filter((l) => Number.isFinite(l.lat) && Number.isFinite(l.lng));
  if (!map) {
    map = L.map('map', { zoomControl: true, scrollWheelZoom: false }).setView([-12.1, -77.03], 12);
    map.on('click', () => map.scrollWheelZoom.enable());
  }
  const dark = document.documentElement.dataset.theme === 'dark';
  const tiles = `https://{s}.basemaps.cartocdn.com/${dark ? 'dark_all' : 'light_all'}/{z}/{x}/{y}{r}.png`;
  if (!tileLayer || tileLayer._url !== tiles) {
    if (tileLayer) tileLayer.remove();
    tileLayer = L.tileLayer(tiles, { attribution: '&copy; OpenStreetMap &copy; CARTO', maxZoom: 19 }).addTo(map);
  }
  if (mapLayer) mapLayer.remove();
  mapLayer = L.layerGroup().addTo(map);
  const s = stats(pts.map(ppm2));
  const ramp = ['--seq-1', '--seq-2', '--seq-3', '--seq-4', '--seq-5'].map(css);
  const q = [0.2, 0.4, 0.6, 0.8].map((p) => { const a = pts.map(ppm2).filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length * p)] : 0; });
  const colorFor = (v) => (v == null ? css('--axis') : ramp[q.filter((t) => v > t).length]);
  const med = comparableMedians(universe);
  for (const l of pts) {
    const v = ppm2(l);
    const g = med.get(groupKey(l));
    const diff = v && g && g.n >= 5 ? (v - g.median) / g.median : null;
    L.circleMarker([l.lat, l.lng], { radius: 7, color: css('--surface-1'), weight: 1.5, fillColor: colorFor(v), fillOpacity: 0.92 })
      .bindPopup(`<b>${esc(l.title)}</b><br>${esc(l.district)}${l.address ? ' · ' + esc(l.address) : ''}<br><b>${fmtMoney(price(l))}</b> · ${fmtNum(area(l))} m² · ${fmtMoney(v)}/m²${diff != null ? `<br>${fmtPct(diff)} vs. mediana de comparables` : ''}<br><a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener">Ver aviso ↗</a>`)
      .addTo(mapLayer);
  }
  if (pts.length) map.fitBounds(L.latLngBounds(pts.map((l) => [l.lat, l.lng])).pad(0.08), { maxZoom: 15 });
  $('#mapNote').textContent = pts.length
    ? `${fmtNum(pts.length)} de ${fmtNum(view.length)} avisos con coordenadas · color = precio/m² (más oscuro, más caro)`
    : 'Ningún aviso tiene coordenadas aún. En urbania.pe usa «📍 Enriquecer fichas» en el userscript para obtenerlas.';
  $('#mapLegend').innerHTML = pts.length ? `<span>${fmtMoney(s.min)}</span><span class="ramp"></span><span>${fmtMoney(s.max)} /m²</span>` : '';
  setTimeout(() => map.invalidateSize(), 50);
}

/* ------------------------------------------------------------------ tablas */
function sortable(table, cfg, onSort) {
  table.querySelectorAll('th[data-sort]').forEach((th) => {
    th.classList.toggle('asc', cfg.sort === th.dataset.sort && cfg.dir === 1);
    th.classList.toggle('desc', cfg.sort === th.dataset.sort && cfg.dir === -1);
    th.onclick = () => { if (cfg.sort === th.dataset.sort) cfg.dir *= -1; else { cfg.sort = th.dataset.sort; cfg.dir = th.classList.contains('num') ? -1 : 1; } onSort(); };
  });
}
const cmp = (a, b, dir) => (a == null && b == null ? 0 : a == null ? 1 : b == null ? -1 : (typeof a === 'string' ? a.localeCompare(b) : a - b) * dir);

function renderDistrictTable() {
  const rows = districtSummary(view);
  const maxP = Math.max(...rows.map((r) => r.ppm2Median || 0), 1);
  rows.sort((a, b) => cmp(a[D.sort], b[D.sort], D.dir));
  const t = $('#tDistricts');
  t.innerHTML = `<thead><tr>
    <th data-sort="district">Distrito</th><th data-sort="n" class="num">Avisos</th><th data-sort="share" class="num">% inventario</th>
    <th data-sort="priceMedian" class="num">Precio mediano</th><th data-sort="ppm2Median" class="num">Precio/m² mediano</th>
    <th class="num">P25 – P75 /m²</th><th data-sort="areaMedian" class="num">Área mediana</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td><button class="link" data-district="${esc(r.district)}">${esc(r.district)}</button></td><td class="num">${fmtNum(r.n)}</td><td class="num">${(r.share * 100).toFixed(1)}%</td>
      <td class="num">${fmtMoney(r.priceMedian, undefined, true)}</td>
      <td class="num heat"><i style="width:${Math.round((r.ppm2Median || 0) / maxP * 100)}%"></i><span>${fmtMoney(r.ppm2Median)}</span></td>
      <td class="num muted">${fmtMoney(r.ppm2P25)} – ${fmtMoney(r.ppm2P75)}</td><td class="num">${r.areaMedian ? fmtNum(r.areaMedian) + ' m²' : '–'}</td></tr>`).join('') + '</tbody>';
  sortable(t, D, renderDistrictTable);
  t.querySelectorAll('[data-district]').forEach((b) => (b.onclick = () => { F.districts = new Set([b.dataset.district]); buildFilterOptions(); applyFilters(); window.scrollTo({ top: 0, behavior: 'smooth' }); }));
}

const dealThr = () => +$('#dealThr').value / 100;

function renderDeals() {
  const deals = findDeals(view, universe, dealThr()).slice(0, 24);
  $('#deals').innerHTML = deals.length ? deals.map(({ l, diff, median, n }) => `
    <a class="deal" href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener">
      <div class="img" ${l.images && l.images[0] ? `style="background-image:url('${esc(l.images[0])}')"` : ''}><span class="pill good">▼ ${Math.abs(diff * 100).toFixed(0)}% bajo mercado</span></div>
      <div class="body">
        <div class="price">${fmtMoney(price(l))}</div>
        <div class="meta">${fmtMoney(ppm2(l))}/m² vs. ${fmtMoney(median)}/m² (${n} comparables)</div>
        <div class="meta">${esc(cap(l.propertyType))} · ${fmtNum(area(l))} m²${l.bedrooms != null ? ` · ${l.bedrooms} dorm.` : ''} · ${esc(l.district)}</div>
      </div></a>`).join('') : '<div class="empty-msg">No hay avisos por debajo del umbral con suficientes comparables (≥ 5 en el mismo distrito, operación y tipo).</div>';
}

function renderMoves() {
  const moves = priceMoves(view);
  const t = $('#tDrops');
  if (!moves.length) { t.innerHTML = '<tbody><tr><td class="empty-msg">Aún no hay cambios de precio. Vuelve a capturar las mismas búsquedas en otros días y el historial se construirá solo.</td></tr></tbody>'; return; }
  t.innerHTML = `<thead><tr><th>Aviso</th><th>Distrito</th><th class="num">Precio inicial</th><th class="num">Precio actual</th><th class="num">Variación</th><th class="num">Cambios</th><th>Desde</th></tr></thead><tbody>` +
    moves.slice(0, 50).map((m) => `<tr><td><a href="${esc(safeUrl(m.l.url))}" target="_blank" rel="noopener" class="t">${esc(m.l.title)}</a></td><td>${esc(m.l.district)}</td>
      <td class="num">${fmtMoney(m.first)}</td><td class="num">${fmtMoney(m.last)}</td>
      <td class="num"><span class="pill ${m.diff < 0 ? 'good' : 'bad'}">${m.diff < 0 ? '▼' : '▲'} ${fmtPct(m.diff, 1)}</span></td>
      <td class="num">${m.changes}</td><td class="muted">${new Date(m.since).toLocaleDateString('es-PE')}</td></tr>`).join('') + '</tbody>';
}

function renderTable() {
  const med = comparableMedians(universe);
  const rows = view.map((l) => {
    const v = ppm2(l), g = med.get(groupKey(l));
    return { l, price: price(l), area: area(l), ppm2: v, diff: v && g && g.n >= 5 ? (v - g.median) / g.median : null, title: l.title, district: l.district, bedrooms: l.bedrooms, bathrooms: l.bathrooms, parking: l.parking, postedDays: l.postedDays, publisher: l.publisher };
  }).sort((a, b) => cmp(a[T.sort], b[T.sort], T.dir));
  const pages = Math.max(1, Math.ceil(rows.length / T.size));
  T.page = Math.min(T.page, pages - 1);
  const slice = rows.slice(T.page * T.size, (T.page + 1) * T.size);
  const t = $('#tListings');
  t.innerHTML = `<thead><tr><th></th><th data-sort="title">Aviso</th><th data-sort="district">Distrito</th><th data-sort="price" class="num">Precio</th><th data-sort="area" class="num">m²</th>
    <th data-sort="ppm2" class="num">Precio/m²</th><th data-sort="diff" class="num">vs. mercado</th><th data-sort="bedrooms" class="num">Dorm.</th><th data-sort="bathrooms" class="num">Baños</th>
    <th data-sort="parking" class="num">Estac.</th><th data-sort="postedDays" class="num">Días</th><th data-sort="publisher">Anunciante</th></tr></thead><tbody>` +
    slice.map((r) => `<tr>
      <td><input type="checkbox" data-sel="${esc(r.l.id)}" ${selected.has(r.l.id) ? 'checked' : ''} aria-label="Seleccionar para comparar"></td>
      <td><a class="t" href="${esc(safeUrl(r.l.url))}" target="_blank" rel="noopener" title="${esc(r.l.title)}">${esc(r.l.title || '(sin título)')}</a><span class="muted">${esc(cap(r.l.propertyType))}${r.l.address ? ' · ' + esc(r.l.address) : ''}${r.l.history && r.l.history.length > 1 ? ' · 💸' : ''}</span></td>
      <td>${esc(r.district)}</td><td class="num">${fmtMoney(r.price)}</td><td class="num">${fmtNum(r.area)}</td><td class="num">${fmtMoney(r.ppm2)}</td>
      <td class="num">${r.diff == null ? '<span class="muted">–</span>' : `<span class="pill ${r.diff <= -0.1 ? 'good' : r.diff >= 0.1 ? 'bad' : ''}">${fmtPct(r.diff)}</span>`}</td>
      <td class="num">${fmtNum(r.bedrooms)}</td><td class="num">${fmtNum(r.bathrooms)}</td><td class="num">${fmtNum(r.parking)}</td><td class="num">${fmtNum(r.postedDays)}</td>
      <td class="muted">${esc(r.publisher || '–')}</td></tr>`).join('') + '</tbody>';
  sortable(t, T, renderTable);
  t.querySelectorAll('[data-sel]').forEach((c) => (c.onchange = () => {
    if (c.checked) { if (selected.size >= 4) { c.checked = false; return toast('Máximo 4 avisos para comparar'); } selected.add(c.dataset.sel); } else selected.delete(c.dataset.sel);
    updateCompareBtn();
  }));
  $('#pager').innerHTML = `<span>${fmtNum(T.page * T.size + 1)}–${fmtNum(Math.min(rows.length, (T.page + 1) * T.size))} de ${fmtNum(rows.length)}</span>
    <button class="btn ghost sm" data-pg="-1" ${T.page === 0 ? 'disabled' : ''}>‹</button><span>${T.page + 1}/${pages}</span><button class="btn ghost sm" data-pg="1" ${T.page >= pages - 1 ? 'disabled' : ''}>›</button>`;
  $$('#pager [data-pg]').forEach((b) => (b.onclick = () => { T.page += +b.dataset.pg; renderTable(); }));
}
function updateCompareBtn() { const b = $('#btnCompare'); b.disabled = selected.size < 2; b.textContent = `⚖️ Comparar (${selected.size})`; }

function openCompare() {
  const ls = ds.listings.filter((l) => selected.has(l.id));
  const med = comparableMedians(universe);
  const rows = [
    ['Precio', (l) => fmtMoney(price(l))], ['Área', (l) => `${fmtNum(area(l))} m²`], ['Precio/m²', (l) => fmtMoney(ppm2(l))],
    ['vs. mercado', (l) => { const g = med.get(groupKey(l)); return g && g.n >= 5 && ppm2(l) ? fmtPct((ppm2(l) - g.median) / g.median) : '–'; }],
    ['Distrito', (l) => esc(l.district)], ['Dirección', (l) => esc(l.address || '–')], ['Tipo', (l) => esc(cap(l.propertyType))],
    ['Dormitorios', (l) => fmtNum(l.bedrooms)], ['Baños', (l) => fmtNum(l.bathrooms)], ['Estacionamientos', (l) => fmtNum(l.parking)],
    ['Antigüedad', (l) => (l.ageYears == null ? '–' : l.ageYears === 0 ? 'Estreno' : `${l.ageYears} años`)], ['Mantenimiento', (l) => fmtMoney(maint(l))],
    ['Días publicado', (l) => fmtNum(l.postedDays)], ['Anunciante', (l) => esc(l.publisher || '–')],
    ['Cambios de precio', (l) => Math.max(0, (l.history || []).length - 1)], ['Aviso', (l) => `<a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener">Abrir ↗</a>`],
  ];
  $('#compareBody').innerHTML = `<table class="tbl"><thead><tr><th></th>${ls.map((l) => `<th>${esc(l.title)}</th>`).join('')}</tr></thead><tbody>${rows.map(([k, f]) => `<tr><td class="muted">${k}</td>${ls.map((l) => `<td>${f(l)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  $('#dlgCompare').showModal();
}

/* ------------------------------------------------------------------ valuador */
function renderValuatorOptions() {
  const cur = $('#vDistrict').value;
  const dists = topCounts(universe.filter((l) => ppm2(l)), (l) => l.district, 500);
  $('#vDistrict').innerHTML = dists.map(([d, n]) => `<option value="${esc(d)}" ${d === cur ? 'selected' : ''}>${esc(d)} (${n})</option>`).join('');
  const curT = $('#vType').value;
  const types = topCounts(universe, (l) => l.propertyType, 30);
  $('#vType').innerHTML = types.map(([t]) => `<option value="${esc(t)}" ${t === curT ? 'selected' : ''}>${esc(cap(t))}</option>`).join('');
}
function runValuation(e) {
  e && e.preventDefault();
  const areaM2 = +$('#vArea').value;
  if (!areaM2) return;
  const r = valuate(universe, { district: $('#vDistrict').value, type: $('#vType').value, operation: F.operation === 'all' ? null : F.operation, areaM2, beds: $('#vBeds').value === '' ? null : +$('#vBeds').value });
  const out = $('#valOut');
  if (!r) { out.innerHTML = '<div class="empty-msg">No hay suficientes comparables en ese distrito. Captura más avisos.</div>'; return; }
  const pos = (v) => Math.max(0, Math.min(100, ((v - r.min) / (r.max - r.min || 1)) * 100));
  out.innerHTML = `
    <div class="muted">Valor estimado (${F.operation === 'alquiler' ? 'renta mensual' : 'precio'})</div>
    <div class="big">${fmtMoney(r.mid)}</div>
    <div class="muted">Rango probable ${fmtMoney(r.low)} – ${fmtMoney(r.high)} · ${fmtMoney(r.ppm2)}/m²</div>
    <div class="range-bar"><i style="left:${pos(r.low)}%"></i><i style="left:${pos(r.mid)}%;height:22px;top:-6px"></i><i style="left:${pos(r.high)}%"></i></div>
    <div class="scale"><span>${fmtMoney(r.min, undefined, true)}</span><span>${fmtMoney(r.max, undefined, true)}</span></div>
    <div class="muted" style="margin-top:8px">${r.n} comparables más parecidos (de ${r.pool}) · ámbito: ${r.scope}</div>
    <ul>${r.comps.slice(0, 6).map((l) => `<li><a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener"><span>${fmtNum(area(l))} m²${l.bedrooms != null ? ` · ${l.bedrooms}D` : ''}</span><span>${fmtMoney(price(l), undefined, true)} · ${fmtMoney(ppm2(l))}/m²</span></a></li>`).join('')}</ul>`;
}

/* ------------------------------------------------------------------ importación */
async function ingest(listings, runs = [], { replace = false, source = 'archivo' } = {}) {
  if (!listings.length) return toast('No se encontraron avisos en los datos importados');
  if (ds.demo) { ds = { listings: [], runs: [] }; }
  const r = mergeInto(ds, listings, { replace });
  ds.runs = [...(ds.runs || []), ...runs].slice(-200);
  ds.demo = false;
  await saveDataset(ds);
  F.operation = null;
  render();
  celebrate();
  toast(`✅ ${fmtNum(listings.length)} avisos desde ${source} · ${r.added} nuevos · ${r.priceChanges} con cambio de precio`, 5000);
  return r;
}

function listenForUserscript() {
  window.addEventListener('message', async (ev) => {
    if (!/^https:\/\/(www\.)?urbania\.pe$/.test(ev.origin)) return;
    const d = ev.data;
    if (!d || d.kind !== 'URBANIA_EXPORT' || !Array.isArray(d.listings)) return;
    if (ev.source) ev.source.postMessage({ kind: 'URBANIA_ACK', batchId: d.batchId, count: d.listings.length }, ev.origin);
    if (seenBatches.has(d.batchId)) return;
    seenBatches.add(d.batchId);
    await ingest(d.listings, d.runs || [], { source: 'urbania.pe 🛰️' });
    history.replaceState(null, '', location.pathname);
  });
}

async function importText(text, replace) {
  try {
    const { listings, runs } = parseImportText(text);
    await ingest(listings, runs, { replace });
  } catch (e) { toast('No se pudo leer: ' + e.message, 5000); }
}

/* ------------------------------------------------------------------ exportación (orbe) */
async function doExport(kind) {
  closeOrb();
  try {
    if (kind === 'csv') exportCSV(view);
    else if (kind === 'json') exportJSON(ds, view);
    else if (kind === 'xlsx') { toast('Generando Excel…'); await exportXLSX(view, universe, dealThr()); }
    else if (kind === 'pdf') { setTimeout(() => window.print(), 300); return; }
    else if (kind === 'png') exportPNGs(charts);
    else if (kind === 'wa') {
      const text = whatsappSummary(view, universe, dealThr(), filtersLabel());
      try { await navigator.clipboard.writeText(text); toast('💬 Resumen copiado. Pégalo en WhatsApp o en tu correo.', 4000); }
      catch { window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener'); }
    } else if (kind === 'supabase') { return openSupabase(true); }
    celebrate();
  } catch (e) { toast('Error al exportar: ' + e.message, 5000); }
}
function closeOrb() { $('#exportOrb').classList.remove('open'); $('#orbBtn').setAttribute('aria-expanded', 'false'); }

/** Confeti con los colores de la paleta */
function celebrate() {
  const c = $('#confetti'), ctx = c.getContext('2d');
  c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio; ctx.scale(devicePixelRatio, devicePixelRatio);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['--series-1', '--series-3', '--series-7', '--series-4', '--series-5'].map(css);
  const ox = innerWidth - 66, oy = innerHeight - 66;
  const parts = Array.from({ length: 140 }, () => ({ x: ox, y: oy, vx: -Math.random() * 13 - 1, vy: -Math.random() * 15 - 3, r: Math.random() * 6 + 3, c: colors[Math.floor(Math.random() * colors.length)], a: Math.random() * 6, va: Math.random() * 0.3 - 0.15 }));
  let f = 0;
  (function tick() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) { p.x += p.vx; p.y += p.vy; p.vy += 0.42; p.vx *= 0.99; p.a += p.va; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore(); }
    if (++f < 130) requestAnimationFrame(tick); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  })();
}

/* ------------------------------------------------------------------ Supabase */
async function refreshSupabaseDot() {
  const cfg = SB.getConfig();
  const user = cfg.url ? await SB.currentUser() : null;
  $('#sbDot').classList.toggle('on', !!user);
  return user;
}
async function openSupabase(autoPush = false) {
  const cfg = SB.getConfig();
  $('#sbUrl').value = cfg.url || ''; $('#sbKey').value = cfg.key || ''; $('#sbEmail').value = cfg.email || '';
  $('#dlgSupabase').showModal();
  const user = await refreshSupabaseDot();
  $('#sbStatus').textContent = user ? `✅ Sesión iniciada como ${user.email}` : cfg.url ? 'Sin sesión: envía el enlace mágico a tu email.' : 'Completa los datos de tu proyecto.';
  if (autoPush && user) sbPush();
}
function saveSbForm() { SB.setConfig({ url: $('#sbUrl').value.trim(), key: $('#sbKey').value.trim(), email: $('#sbEmail').value.trim() }); }
async function sbPush() {
  saveSbForm();
  try {
    $('#sbStatus').textContent = 'Subiendo…';
    const n = await SB.push(ds.listings.filter((l) => l.source !== 'demo'), (i, t) => ($('#sbStatus').textContent = `Subiendo ${i}/${t}…`));
    $('#sbStatus').textContent = `✅ ${n} avisos sincronizados (el historial de precios lo registra la base de datos).`;
    celebrate();
  } catch (e) { $('#sbStatus').textContent = '⚠️ ' + (e.message || e); }
}

/* ------------------------------------------------------------------ eventos */
function bindUI() {
  // moneda / TC / tema
  $$('.topbar [data-cur]').forEach((b) => (b.onclick = () => { state.currency = b.dataset.cur; localStorage.setItem('ui-cur', state.currency); $$('.topbar [data-cur]').forEach((x) => x.classList.toggle('on', x === b)); F.pmin = F.pmax = null; $('#fPmin').value = $('#fPmax').value = ''; applyFilters(); }));
  $('#fx').onchange = () => { const v = +$('#fx').value; if (v > 1) { state.fx = v; localStorage.setItem('ui-fx', v); applyFilters(); } };
  $('#btnTheme').onclick = () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; localStorage.setItem('ui-theme', t); if (ds.listings.length) renderAll(); };

  // filtros
  $$('#fOperation button').forEach((b) => (b.onclick = () => { F.operation = b.dataset.v; F.type = ''; F.districts = null; buildFilterOptions(); applyFilters(); }));
  $('#fType').onchange = (e) => { F.type = e.target.value; applyFilters(); };
  $$('#fBeds button').forEach((b) => (b.onclick = () => { F.beds.has(b.dataset.v) ? F.beds.delete(b.dataset.v) : F.beds.add(b.dataset.v); buildFilterOptions(); applyFilters(); }));
  const num = (id, key) => { $(id).oninput = debounce(() => { const v = $(id).value; F[key] = v === '' ? null : +v; applyFilters(); }, 350); };
  num('#fPmin', 'pmin'); num('#fPmax', 'pmax'); num('#fAmin', 'amin'); num('#fAmax', 'amax');
  $('#fText').oninput = debounce(() => { F.text = $('#fText').value.trim(); applyFilters(); }, 300);
  $('#fReset').onclick = () => { Object.assign(F, { type: '', districts: null, pmin: null, pmax: null, amin: null, amax: null, text: '' }); F.beds.clear(); $$('.filters input').forEach((i) => (i.value = '')); buildFilterOptions(); applyFilters(); };
  // dropdown de distritos
  $('#fDistrictBtn').onclick = (e) => { e.stopPropagation(); $('#fDistrictWrap').classList.toggle('open'); };
  document.addEventListener('click', (e) => { if (!$('#fDistrictWrap').contains(e.target)) $('#fDistrictWrap').classList.remove('open'); });
  $('#fDistrictSearch').oninput = () => buildFilterOptions();
  $('#fDistrictList').onchange = () => {
    const all = topCounts(universe, (l) => l.district, 500).map(([d]) => d);
    if (!F.districts) F.districts = new Set(all);
    $$('#fDistrictList input').forEach((i) => (i.checked ? F.districts.add(i.value) : F.districts.delete(i.value)));
    if (F.districts.size === all.length) F.districts = null;
    buildFilterOptions(); applyFilters();
  };
  $$('[data-dd]').forEach((b) => (b.onclick = () => { F.districts = b.dataset.dd === 'all' ? null : new Set(); buildFilterOptions(); applyFilters(); }));

  // oportunidades / valuador / comparador
  $('#dealThr').oninput = debounce(() => { $('#dealThrV').textContent = $('#dealThr').value + '%'; renderDeals(); renderKPIs(); renderCharts(); }, 120);
  $('#valForm').onsubmit = runValuation;
  $('#btnCompare').onclick = openCompare;

  // demo / importación
  $('#btnDemo').onclick = async () => { ds = { listings: [], runs: [], demo: true }; mergeInto(ds, makeDemo()); ds.demo = true; await saveDataset(ds); F.operation = null; render(); celebrate(); };
  $('#btnClearDemo').onclick = async () => { ds = { listings: [], runs: [] }; await saveDataset(ds); render(); };
  const openImport = () => $('#dlgImport').showModal();
  $('#btnImport').onclick = openImport; $('#btnImport2').onclick = openImport;
  $('#dropZone').onclick = () => $('#fileInput').click();
  $('#fileInput').onchange = async (e) => { const f = e.target.files[0]; if (f) { $('#dlgImport').close(); await importText(await f.text(), $('#importReplace').checked); } e.target.value = ''; };
  $('#btnPasteImport').onclick = async (e) => { const t = $('#pasteArea').value; if (!t.trim()) return; e.preventDefault(); $('#dlgImport').close(); await importText(t, $('#importReplace').checked); $('#pasteArea').value = ''; };

  // arrastrar y soltar en toda la página
  let dragDepth = 0;
  addEventListener('dragenter', (e) => { if (e.dataTransfer.types.includes('Files')) { dragDepth++; $('#dropOverlay').hidden = false; } });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropOverlay').hidden = true; } });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', async (e) => { e.preventDefault(); dragDepth = 0; $('#dropOverlay').hidden = true; const f = e.dataTransfer.files[0]; if (f) await importText(await f.text(), false); });

  // orbe de exportación
  $('#orbBtn').onclick = () => { const o = $('#exportOrb').classList.toggle('open'); $('#orbBtn').setAttribute('aria-expanded', String(o)); };
  $$('#orbMenu [data-x]').forEach((b) => (b.onclick = () => doExport(b.dataset.x)));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeOrb(); });
  document.addEventListener('click', (e) => { if (!$('#exportOrb').contains(e.target)) closeOrb(); });

  // supabase
  $('#btnSupabase').onclick = () => openSupabase();
  $('#sbLogin').onclick = async () => { saveSbForm(); try { await SB.sendMagicLink($('#sbEmail').value.trim()); $('#sbStatus').textContent = '📧 Revisa tu correo y abre el enlace en este navegador.'; } catch (e) { $('#sbStatus').textContent = '⚠️ ' + (e.message || e); } };
  $('#sbPush').onclick = sbPush;
  $('#sbPull').onclick = async () => { saveSbForm(); try { $('#sbStatus').textContent = 'Descargando…'; const ls = await SB.pull(); $('#dlgSupabase').close(); await ingest(ls, [], { source: 'Supabase ☁️' }); } catch (e) { $('#sbStatus').textContent = '⚠️ ' + (e.message || e); } };

  matchMedia('print').addEventListener('change', () => Object.values(charts).forEach((c) => c.resize()));
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

init().catch((e) => { console.error(e); toast('Error al iniciar: ' + e.message, 6000); });
