// Urbania Intelligence · lógica del tablero
import { loadDataset, saveDataset, mergeInto, parseImportText } from './store.js';
import { relocate } from './ubigeo.js';
import {
  state, price, ppm2, area, maint, stats, comparableMedians, groupKey, findDeals, priceMoves, valuate, topCounts,
  classify, POSITION, TIERS, FRESHNESS, SIZES, fmtMoney, fmtNum, fmtPct, rentalYield,
} from './analytics.js';
import { exportCSV, exportJSON, exportXLSX, exportPNGs, exportGridView, clientSummary, districtSummary } from './exporters.js';
import { createGrid } from './grid.js';
import * as SB from './supabase.js';

/* ------------------------------------------------------------------ estado */
let ds = { listings: [], runs: [] };
let view = [];          // avisos que pasan todos los filtros
let universe = [];      // avisos de la operación activa (base de comparables)
let cls = new Map();    // id → clasificación
const charts = {};
let map, mapLayer, tileLayer;
const F = { operation: null, type: '', districts: null, cls: '', pmin: null, pmax: null, amin: null, amax: null, beds: new Set(), text: '' };
let grid = null;
const Y = { sort: 'yield', dir: -1 };
const D = { sort: 'n', dir: -1 };
const selected = new Set();
const seenBatches = new Set();

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '—');
const CLS_DIMS = { position: 'Posición vs. mercado', tier: 'Segmento de precio', freshness: 'Antigüedad del aviso', size: 'Tamaño', beds: 'Dormitorios' };
const POS_COLORS = () => ({
  'Oportunidad': css('--div-n2'), 'Bajo mercado': css('--div-n1'), 'En mercado': css('--div-0'),
  'Sobre mercado': css('--div-p1'), 'Muy sobre mercado': css('--div-p2'), 'Sin comparables': css('--div-na'),
});
const POS_ORDER = [...POSITION.map((p) => p.label), 'Sin comparables'];

function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), ms);
}

/* ------------------------------------------------------------------ arranque */
async function init() {
  state.fx = +localStorage.getItem('ui-fx') || 3.75;
  state.currency = localStorage.getItem('ui-cur') || 'USD';
  $('#fx').value = state.fx;
  $$('[data-cur]').forEach((b) => b.classList.toggle('on', b.dataset.cur === state.currency));
  const self = location.origin;
  $('#selfUrl').textContent = self; $('#selfUrl2').textContent = self;

  ds = await loadDataset();
  if (ds.demo) { ds = { listings: [], runs: [] }; await saveDataset(ds); } // limpia restos de versiones anteriores
  // Datos guardados antes del reconocimiento de distritos: completa provincia y corrige el distrito.
  if (ds.listings.some((l) => !l.province)) { ds.listings.forEach(relocate); await saveDataset(ds); }
  bindUI();
  listenForCapturer();
  refreshSupabaseDot().then(() => { if (sbUser && pendingSync()) autoSync(); });
  if (location.hash === '#import') toast('Esperando datos del capturador…', 8000);
  render();
}

function render() {
  const has = ds.listings.length > 0;
  $('#empty').hidden = has;
  $('#app').hidden = !has;
  $('#filters').hidden = !has;
  $('#btnExport').disabled = !has;
  if (!has) { $('#datasetInfo').textContent = 'Sin datos cargados'; $('#filterSummary').textContent = 'Sin datos'; renderSyncInfo(); return; }
  const last = ds.listings.reduce((m, l) => (l.lastSeen > m ? l.lastSeen : m), '');
  $('#datasetInfo').innerHTML = `<b>${fmtNum(ds.listings.length)} avisos</b> guardados en este navegador<br>Actualizado ${last ? new Date(last).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}`;
  renderSyncInfo();
  if (!F.operation) {
    const ops = topCounts(ds.listings, (l) => l.operation, 3);
    F.operation = ops.length ? ops[0][0] : 'all';
  }
  renderLoadNote();
  buildFilterOptions();
  applyFilters();
}

/** Clasificación de toda la base: cada operación se compara solo con su propio mercado. */
let clsAllKey = '', clsAll = new Map();
function getClsAll() {
  const key = `${ds.listings.length}|${state.currency}|${state.fx}|${ds.lastLoad ? ds.lastLoad.at : ''}`;
  if (key !== clsAllKey) {
    clsAll = new Map();
    for (const op of new Set(ds.listings.map((l) => l.operation))) for (const [k, v] of classify(ds.listings.filter((l) => l.operation === op))) clsAll.set(k, v);
    clsAllKey = key;
  }
  return clsAll;
}

/* ------------------------------------------------------------------ filtros */
function passes(l, skip = {}) {
  if (!skip.op && F.operation !== 'all' && l.operation !== F.operation) return false;
  if (!skip.type && F.type && l.propertyType !== F.type) return false;
  if (F.districts && !F.districts.has(l.district)) return false;
  const p = price(l), a = area(l);
  if (F.pmin != null && !(p >= F.pmin)) return false;
  if (F.pmax != null && !(p <= F.pmax)) return false;
  if (F.amin != null && !(a >= F.amin)) return false;
  if (F.amax != null && !(a <= F.amax)) return false;
  if (F.beds.size) { if (l.bedrooms == null || !F.beds.has(String(Math.min(l.bedrooms, 4)))) return false; }
  if (F.text && !`${l.title} ${l.address} ${l.district} ${l.publisher} ${l.description || ''}`.toLowerCase().includes(F.text.toLowerCase())) return false;
  if (!skip.cls && F.cls) { const [dim, val] = F.cls.split('::'); if ((cls.get(l.id) || {})[dim] !== val) return false; }
  return true;
}

function buildFilterOptions() {
  $$('#fOperation button').forEach((b) => b.classList.toggle('on', b.dataset.v === F.operation));
  const opPool = ds.listings.filter((l) => F.operation === 'all' || l.operation === F.operation);
  const types = topCounts(opPool, (l) => l.propertyType, 50);
  $('#fType').innerHTML = '<option value="">Todos los tipos</option>' + types.map(([t, n]) => `<option value="${esc(t)}" ${t === F.type ? 'selected' : ''}>${esc(cap(t))} (${fmtNum(n)})</option>`).join('');
  const dists = topCounts(opPool, (l) => l.district, 1000);
  const q = $('#fDistrictSearch').value.toLowerCase();
  $('#fDistrictList').innerHTML = dists.filter(([d]) => d.toLowerCase().includes(q)).map(([d, n]) =>
    `<label><input type="checkbox" value="${esc(d)}" ${!F.districts || F.districts.has(d) ? 'checked' : ''}/> ${esc(d)} <small>${fmtNum(n)}</small></label>`).join('');
  const provs = topCounts(opPool, (l) => l.province, 20);
  const pd = new Map(); for (const l of opPool) if (l.province && l.district) { if (!pd.has(l.province)) pd.set(l.province, new Set()); pd.get(l.province).add(l.district); }
  $('#fProvBtns').innerHTML = provs.length > 1 ? `<span>Provincia:</span>${provs.map(([p, n]) => `<button class="link" data-prov="${esc(p)}">Solo ${esc(p)} <small>${fmtNum(n)}</small></button>`).join('')}` : '';
  $$('#fProvBtns [data-prov]').forEach((b) => (b.onclick = () => { F.districts = new Set(pd.get(b.dataset.prov)); buildFilterOptions(); applyFilters(); }));
  $('#fDistrictBtn').textContent = !F.districts ? 'Todos los distritos' : F.districts.size === 1 ? [...F.districts][0] : `${F.districts.size} distritos`;
  $$('#fBeds button').forEach((b) => b.classList.toggle('on', F.beds.has(b.dataset.v)));
  const groups = [
    ['position', POS_ORDER], ['tier', [...TIERS, 'Sin dato']], ['freshness', [...FRESHNESS.map((f) => f.label), 'Sin dato']], ['size', [...SIZES.map((s) => s.label), 'Sin dato']],
  ];
  $('#fClass').innerHTML = '<option value="">Todas las clasificaciones</option>' + groups.map(([dim, vals]) =>
    `<optgroup label="${CLS_DIMS[dim]}">${vals.map((v) => `<option value="${dim}::${esc(v)}" ${F.cls === `${dim}::${v}` ? 'selected' : ''}>${esc(v)}</option>`).join('')}</optgroup>`).join('');
}

function applyFilters() {
  universe = ds.listings.filter((l) => F.operation === 'all' || l.operation === F.operation);
  cls = classify(universe);
  view = universe.filter((l) => passes(l));
  renderAll();
}

function filtersLabel() {
  const parts = [F.operation === 'all' ? 'Venta y alquiler' : cap(F.operation)];
  if (F.type) parts.push(cap(F.type));
  if (F.districts) parts.push(F.districts.size <= 3 ? [...F.districts].join(', ') : `${F.districts.size} distritos`);
  if (F.cls) parts.push(F.cls.split('::')[1]);
  if (F.beds.size) parts.push([...F.beds].sort().join('/') + ' dorm.');
  return parts.join(' · ') + ` · ${state.currency} (T.C. ${state.fx})`;
}
function setClassFilter(dim, val) {
  const v = `${dim}::${val}`;
  F.cls = F.cls === v ? '' : v;
  buildFilterOptions(); applyFilters();
  toast(F.cls ? `Filtro aplicado: ${val}` : 'Filtro de clasificación eliminado');
}

/* ------------------------------------------------------------------ render */
function renderAll() {
  $('#filterSummary').textContent = `${fmtNum(view.length)} avisos · ${filtersLabel()}`;
  renderKPIs();
  renderClassification();
  renderCharts();
  renderMap();
  renderDistrictTable();
  renderYield();
  renderDeals();
  renderValuatorOptions();
  renderMoves();
  grid.refresh();
}

function renderLoadNote() {
  const n = ds.lastLoad;
  const el = $('#loadNote');
  if (!n) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<span><b>Carga del ${new Date(n.at).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' })}</b> · ${fmtNum(n.received)} avisos recibidos (${fmtNum(n.added)} nuevos, ${fmtNum(n.updated)} actualizados${n.priceChanges ? `, ${fmtNum(n.priceChanges)} con cambio de precio` : ''}) desde ${esc(n.source)}.</span>
    <span class="muted">${n.ops.map(([k, v]) => `${cap(k)}: ${fmtNum(v)}`).join(' · ')} · ${fmtNum(n.types)} ${n.types === 1 ? 'tipo' : 'tipos'} · ${fmtNum(n.districts)} ${n.districts === 1 ? 'distrito' : 'distritos'}</span>
    <button class="link" id="dismissLoad">Ocultar</button>`;
  $('#dismissLoad').onclick = async () => { delete ds.lastLoad; await saveDataset(ds); el.hidden = true; };
}

function renderKPIs() {
  const pr = stats(view.map(price)), pp = stats(view.map(ppm2)), ar = stats(view.map(area)), mt = stats(view.map(maint));
  const days = stats(view.map((l) => l.postedDays));
  const deals = findDeals(view, universe, dealThr());
  const drops = priceMoves(view).filter((m) => m.diff < 0);
  const geo = view.filter((l) => l.lat).length;
  const cur = state.currency;
  const tiles = [
    ['Inventario', fmtNum(view.length), `${fmtNum(new Set(view.map((l) => l.district)).size)} distritos · ${fmtNum(geo)} geolocalizados`],
    [`Precio mediano (${cur})`, fmtMoney(pr.median, undefined, true), pr.n ? `P25 ${fmtMoney(pr.p25, undefined, true)} · P75 ${fmtMoney(pr.p75, undefined, true)}` : 'Sin precios'],
    [`Precio por m² (${cur})`, fmtMoney(pp.median), pp.n ? `Rango típico ${fmtMoney(pp.p25)} – ${fmtMoney(pp.p75)}` : 'Sin áreas informadas'],
    ['Área mediana', ar.n ? `${fmtNum(ar.median)} m²` : '–', `${fmtNum(ar.n)} avisos con área`],
    ['Mantenimiento mediano', fmtMoney(mt.median), mt.n ? `${fmtNum(mt.n)} avisos lo informan` : 'No informado'],
    ['Oportunidades', fmtNum(deals.length), `≥ ${Math.round(dealThr() * 100)} % bajo comparables`],
    ['Reducciones de precio', fmtNum(drops.length), drops.length ? `Variación mediana ${fmtPct(stats(drops.map((d) => d.diff)).median, 1)}` : 'Requiere capturas sucesivas'],
    ['Días publicado (mediana)', days.n ? fmtNum(days.median) : '–', days.n ? `${fmtNum(view.filter((l) => l.postedDays > 90).length)} avisos con más de 90 días` : 'No informado'],
  ];
  $('#kpis').innerHTML = tiles.map(([l, v, s]) => `<div class="kpi"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');
}

/* ------------------------------------------------------------------ gráficos (base) */
function chartBase() {
  Chart.defaults.font.family = '"Inter", system-ui, sans-serif';
  Chart.defaults.font.size = 12;
  Chart.defaults.color = css('--text-secondary');
  Chart.defaults.borderColor = css('--grid');
  return {
    responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
    plugins: {
      legend: { display: false },
      tooltip: { backgroundColor: css('--surface-1'), titleColor: css('--text-primary'), bodyColor: css('--text-primary'), borderColor: css('--border-strong'), borderWidth: 1, padding: 10, cornerRadius: 8, displayColors: false, titleFont: { weight: '600' } },
    },
  };
}
function mk(id, cfg) { if (charts[id]) charts[id].destroy(); charts[id] = new Chart(document.getElementById(id), cfg); return charts[id]; }
function destroy(id) { if (charts[id]) { charts[id].destroy(); delete charts[id]; } }
const axis = (title, extra = {}) => ({ title: { display: !!title, text: title, color: css('--text-secondary') }, grid: { color: css('--grid') }, border: { color: css('--axis') }, ...extra });
const money = (v) => fmtMoney(v, undefined, true);
const hover = (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; };

/* ------------------------------------------------------------------ clasificación */
function renderClassification() {
  const colors = POS_COLORS();
  // Leyenda clicable
  $('#posLegend').innerHTML = POS_ORDER.map((p) => `<button data-pos="${esc(p)}"><i style="background:${colors[p]}"></i>${p}${p === 'Oportunidad' ? ' (≤ −15 %)' : p === 'Bajo mercado' ? ' (−15 a −5 %)' : p === 'En mercado' ? ' (± 5 %)' : p === 'Sobre mercado' ? ' (5 a 15 %)' : p === 'Muy sobre mercado' ? ' (≥ 15 %)' : ''}</button>`).join('');
  $$('#posLegend [data-pos]').forEach((b) => (b.onclick = () => setClassFilter('position', b.dataset.pos)));

  // Barras 100 % apiladas por distrito
  const base = chartBase();
  const byD = new Map();
  for (const l of view) { const d = l.district || '—'; if (!byD.has(d)) byD.set(d, []); byD.get(d).push(l); }
  const districts = [...byD.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 18);
  const labels = districts.map(([d, arr]) => `${d} (${arr.length})`);
  const datasets = POS_ORDER.map((p) => ({
    label: p,
    data: districts.map(([, arr]) => (arr.filter((l) => (cls.get(l.id) || {}).position === p).length / arr.length) * 100),
    counts: districts.map(([, arr]) => arr.filter((l) => (cls.get(l.id) || {}).position === p).length),
    backgroundColor: colors[p], borderColor: css('--surface-1'), borderWidth: { right: 1.5 }, borderSkipped: false, barPercentage: 0.72,
  }));
  mk('cPosition', {
    type: 'bar', data: { labels, datasets },
    options: {
      ...base, indexAxis: 'y',
      plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { title: (c) => districts[c[0].dataIndex][0], label: (c) => `${c.dataset.label}: ${c.dataset.counts[c.dataIndex]} avisos (${c.raw.toFixed(0)} %)` } } },
      scales: { x: axis('', { stacked: true, max: 100, ticks: { callback: (v) => v + ' %' } }), y: axis('', { stacked: true, grid: { display: false } }) },
      onClick: (_, els) => {
        if (!els.length) return;
        const d = districts[els[0].index][0], p = POS_ORDER[els[0].datasetIndex];
        F.districts = new Set([d]); F.cls = `position::${p}`; buildFilterOptions(); applyFilters();
        toast(`Filtro aplicado: ${d} · ${p}`);
      },
      onHover: hover,
    },
  });

  // Matriz tipo × operación (independiente de los filtros de operación y tipo)
  const pool = ds.listings.filter((l) => passes(l, { op: true, type: true, cls: true }));
  const ops = topCounts(pool, (l) => l.operation, 5).map(([o]) => o);
  const types = topCounts(pool, (l) => l.propertyType, 30).map(([t]) => t);
  const cell = (op, t) => pool.filter((l) => l.operation === op && l.propertyType === t);
  $('#tMatrix').innerHTML = `<thead><tr><th>Tipo</th>${ops.map((o) => `<th class="num">${esc(cap(o))}: avisos</th><th class="num">${esc(cap(o))}: ${state.currency}/m²</th>`).join('')}</tr></thead><tbody>` +
    types.map((t) => `<tr><td><button class="cell-btn" data-type="${esc(t)}">${esc(cap(t))}</button></td>${ops.map((o) => { const arr = cell(o, t); const s = stats(arr.map(ppm2)); return `<td class="num">${arr.length ? `<button class="cell-btn" data-type="${esc(t)}" data-op="${esc(o)}">${fmtNum(arr.length)}</button>` : '<span class="muted">–</span>'}</td><td class="num">${fmtMoney(s.median)}</td>`; }).join('')}</tr>`).join('') + '</tbody>';
  $$('#tMatrix [data-type]').forEach((b) => (b.onclick = () => { if (b.dataset.op) F.operation = b.dataset.op; F.type = b.dataset.type; buildFilterOptions(); applyFilters(); }));

  // Bloques de segmentos
  const block = (dim, order) => {
    const counts = new Map(order.map((k) => [k, 0]));
    for (const l of view) { const v = (cls.get(l.id) || {})[dim] || 'Sin dato'; counts.set(v, (counts.get(v) || 0) + 1); }
    const rows = [...counts.entries()].filter(([, n]) => n > 0);
    const max = Math.max(1, ...rows.map(([, n]) => n));
    return `<div class="seg-block"><h4>${CLS_DIMS[dim]}</h4>${rows.map(([k, n]) => `<button class="seg-row ${F.cls === `${dim}::${k}` ? 'on' : ''}" data-dim="${dim}" data-val="${esc(k)}"><span>${esc(k)}</span><span class="n">${fmtNum(n)} · ${(n / Math.max(1, view.length) * 100).toFixed(0)} %</span><span class="bar"><i style="width:${(n / max) * 100}%"></i></span></button>`).join('')}</div>`;
  };
  $('#segBlocks').innerHTML = block('tier', [...TIERS, 'Sin dato']) + block('freshness', [...FRESHNESS.map((f) => f.label), 'Sin dato']) + block('size', [...SIZES.map((s) => s.label), 'Sin dato']);
  $$('#segBlocks [data-dim]').forEach((b) => (b.onclick = () => setClassFilter(b.dataset.dim, b.dataset.val)));
}

/* ------------------------------------------------------------------ mercado */
const whiskerPlugin = {
  id: 'whisker',
  afterDatasetsDraw(chart) {
    const w = chart.options.plugins.whisker; if (!w) return;
    const { ctx, scales: { x, y } } = chart;
    ctx.save(); ctx.strokeStyle = w.color; ctx.lineWidth = 1.25;
    w.data.forEach((d, i) => {
      if (d.p25 == null) return;
      const yy = y.getPixelForValue(i);
      ctx.beginPath(); ctx.moveTo(x.getPixelForValue(d.p25), yy); ctx.lineTo(x.getPixelForValue(d.p75), yy); ctx.stroke();
      for (const v of [d.p25, d.p75]) { ctx.beginPath(); ctx.moveTo(x.getPixelForValue(v), yy - 4); ctx.lineTo(x.getPixelForValue(v), yy + 4); ctx.stroke(); }
    });
    ctx.restore();
  },
};

function renderCharts() {
  const base = chartBase();
  const s1 = css('--series-1');

  const d1 = districtSummary(view).filter((d) => d.ppm2Median && d.n >= 2).slice(0, 18).sort((a, b) => b.ppm2Median - a.ppm2Median);
  mk('cDistrict', {
    type: 'bar',
    data: { labels: d1.map((d) => d.district), datasets: [{ data: d1.map((d) => d.ppm2Median), backgroundColor: s1, borderRadius: 3, borderSkipped: 'start', barPercentage: 0.6 }] },
    options: {
      ...base, indexAxis: 'y',
      plugins: {
        ...base.plugins, whisker: { data: d1.map((d) => ({ p25: d.ppm2P25, p75: d.ppm2P75 })), color: css('--text-secondary') },
        tooltip: { ...base.plugins.tooltip, callbacks: { label: (c) => { const d = d1[c.dataIndex]; return [`Mediana: ${fmtMoney(d.ppm2Median)} por m²`, `P25–P75: ${fmtMoney(d.ppm2P25)} – ${fmtMoney(d.ppm2P75)}`, `${d.n} avisos · precio mediano ${fmtMoney(d.priceMedian, undefined, true)}`]; } } },
      },
      scales: { x: axis(`${state.currency} por m²`, { ticks: { callback: money } }), y: axis('', { grid: { display: false } }) },
      onClick: (_, els) => { if (!els.length) return; F.districts = new Set([d1[els[0].index].district]); buildFilterOptions(); applyFilters(); },
      onHover: hover,
    },
    plugins: [whiskerPlugin],
  });

  const vals = view.map(ppm2).filter(Number.isFinite).sort((a, b) => a - b);
  if (vals.length > 2) {
    const lo = vals[Math.floor(vals.length * 0.02)], hi = vals[Math.max(0, Math.ceil(vals.length * 0.98) - 1)];
    const bins = 16, step = (hi - lo) / bins || 1;
    const counts = Array(bins).fill(0);
    vals.forEach((v) => { if (v >= lo && v <= hi) counts[Math.min(bins - 1, Math.floor((v - lo) / step))]++; });
    const med = stats(vals).median;
    $('#histNote').textContent = `Avisos por tramo · mediana ${fmtMoney(med)} por m² (se excluye el 2 % extremo)`;
    mk('cHist', {
      type: 'bar',
      data: { labels: counts.map((_, i) => lo + step * (i + 0.5)), datasets: [{ data: counts, backgroundColor: counts.map((_, i) => (lo + step * i <= med && med < lo + step * (i + 1) ? css('--seq-5') : s1)), borderRadius: 2, borderSkipped: 'start', barPercentage: 1, categoryPercentage: 0.9 }] },
      options: {
        ...base,
        plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { title: (c) => `${fmtMoney(lo + step * c[0].dataIndex)} – ${fmtMoney(lo + step * (c[0].dataIndex + 1))} por m²`, label: (c) => `${c.raw} avisos` } } },
        scales: { x: axis('', { grid: { display: false }, ticks: { maxRotation: 0, callback: function (v, i) { return i % 4 === 0 ? money(this.getLabelForValue(v)) : ''; } } }), y: axis('Avisos', { beginAtZero: true, ticks: { precision: 0 } }) },
      },
    });
  } else { destroy('cHist'); $('#histNote').textContent = 'Datos insuficientes'; }

  const dealIds = new Set(findDeals(view, universe, dealThr()).map((d) => d.l.id));
  const pts = view.filter((l) => price(l) && area(l));
  const pA = stats(pts.map(area)), pP = stats(pts.map(price));
  const capA = pA.p75 + (pA.p75 - pA.p25) * 4, capP = pP.p75 + (pP.p75 - pP.p25) * 4;
  const inR = pts.filter((l) => area(l) <= capA && price(l) <= capP);
  const toPt = (l) => ({ x: area(l), y: price(l), l });
  mk('cScatter', {
    type: 'scatter',
    data: { datasets: [
      { label: 'Avisos', data: inR.filter((l) => !dealIds.has(l.id)).map(toPt), backgroundColor: s1 + '99', borderColor: css('--surface-1'), borderWidth: 1, pointRadius: 4, pointHoverRadius: 6 },
      { label: 'Oportunidades', data: inR.filter((l) => dealIds.has(l.id)).map(toPt), backgroundColor: css('--div-p2'), borderColor: css('--surface-1'), borderWidth: 1.5, pointRadius: 5.5, pointHoverRadius: 7 },
    ] },
    options: {
      ...base,
      plugins: {
        ...base.plugins,
        legend: { display: true, position: 'top', align: 'end', labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 7, boxHeight: 7, color: css('--text-primary') } },
        tooltip: { ...base.plugins.tooltip, callbacks: { title: (c) => c[0].raw.l.title, label: (c) => { const l = c.raw.l; return [`${fmtMoney(price(l))} · ${fmtNum(area(l))} m² · ${fmtMoney(ppm2(l))} por m²`, `${l.district}${l.bedrooms != null ? ` · ${l.bedrooms} dorm.` : ''}`]; } } },
      },
      scales: { x: axis('Área (m²)', { beginAtZero: true }), y: axis(`Precio (${state.currency})`, { ticks: { callback: money } }) },
      onClick: (_, els) => { if (!els.length) return; const l = charts.cScatter.data.datasets[els[0].datasetIndex].data[els[0].index].l; if (safeUrl(l.url)) window.open(l.url, '_blank', 'noopener'); },
      onHover: hover,
    },
  });

  const bedLabels = ['Estudio', '1', '2', '3', '4', '5+'];
  const bedCounts = bedLabels.map(() => 0);
  view.forEach((l) => { if (l.bedrooms != null) bedCounts[Math.min(5, l.bedrooms)]++; });
  const bedMed = bedLabels.map((_, i) => stats(view.filter((l) => l.bedrooms != null && Math.min(5, l.bedrooms) === i).map(price)).median);
  mk('cBeds', {
    type: 'bar',
    data: { labels: bedLabels, datasets: [{ data: bedCounts, backgroundColor: s1, borderRadius: 3, borderSkipped: 'start', barPercentage: 0.6 }] },
    options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { title: (c) => `${c[0].label} dormitorio(s)`, label: (c) => [`${c.raw} avisos`, `Precio mediano ${fmtMoney(bedMed[c.dataIndex], undefined, true)}`] } } }, scales: { x: axis('Dormitorios', { grid: { display: false } }), y: axis('', { beginAtZero: true, ticks: { precision: 0 } }) } },
  });

  const pubs = topCounts(view, (l) => l.publisher, 12);
  const total = view.length || 1;
  mk('cPublisher', {
    type: 'bar',
    data: { labels: pubs.map(([k]) => (k.length > 30 ? k.slice(0, 29) + '…' : k)), datasets: [{ data: pubs.map(([, v]) => v), backgroundColor: pubs.map(([k]) => (k === 'Otros' ? css('--axis') : s1)), borderRadius: 3, borderSkipped: 'start', barPercentage: 0.7 }] },
    options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { title: (c) => pubs[c[0].dataIndex][0], label: (c) => `${c.raw} avisos · ${(c.raw / total * 100).toFixed(1)} % del inventario` } } }, scales: { x: axis('', { grid: { display: false } }), y: axis('Avisos', { beginAtZero: true, ticks: { precision: 0 } }) } },
  });
}

/* ------------------------------------------------------------------ mapa */
function renderMap() {
  const pts = view.filter((l) => Number.isFinite(l.lat) && Number.isFinite(l.lng));
  if (!map) {
    map = L.map('map', { scrollWheelZoom: false }).setView([-12.1, -77.03], 12);
    map.on('click', () => map.scrollWheelZoom.enable());
  }
  const dark = document.documentElement.dataset.theme === 'dark';
  const url = `https://{s}.basemaps.cartocdn.com/${dark ? 'dark_all' : 'light_all'}/{z}/{x}/{y}{r}.png`;
  if (!tileLayer || tileLayer._url !== url) { if (tileLayer) tileLayer.remove(); tileLayer = L.tileLayer(url, { attribution: '&copy; OpenStreetMap &copy; CARTO', maxZoom: 19 }).addTo(map); }
  if (mapLayer) mapLayer.remove();
  mapLayer = L.layerGroup().addTo(map);
  const sorted = pts.map(ppm2).filter(Number.isFinite).sort((a, b) => a - b);
  const q = [0.2, 0.4, 0.6, 0.8].map((p) => (sorted.length ? sorted[Math.floor(sorted.length * p)] : 0));
  const ramp = ['--seq-1', '--seq-2', '--seq-3', '--seq-4', '--seq-5'].map(css);
  for (const l of pts) {
    const v = ppm2(l), k = cls.get(l.id) || {};
    L.circleMarker([l.lat, l.lng], { radius: 6.5, color: css('--surface-1'), weight: 1.5, fillColor: v == null ? css('--axis') : ramp[q.filter((t) => v > t).length], fillOpacity: 0.95 })
      .bindPopup(`<b>${esc(l.title)}</b><br>${esc(l.district)}${l.address ? ' · ' + esc(l.address) : ''}<br>${fmtMoney(price(l))} · ${fmtNum(area(l))} m² · ${fmtMoney(v)} por m²<br>${esc(k.position || '')}${k.diff != null ? ` (${fmtPct(k.diff)})` : ''}${safeUrl(l.url) ? `<br><a href="${esc(l.url)}" target="_blank" rel="noopener">Ver aviso</a>` : ''}`)
      .addTo(mapLayer);
  }
  $('#mapCard').hidden = !pts.length;
  if (pts.length) map.fitBounds(L.latLngBounds(pts.map((l) => [l.lat, l.lng])).pad(0.08), { maxZoom: 15 });
  $('#mapNote').textContent = pts.length
    ? `${fmtNum(pts.length)} de ${fmtNum(view.length)} avisos con coordenadas. El color indica el precio por m² (quintiles).`
    : 'Los avisos filtrados no tienen coordenadas. Activa «Incluir ficha completa» en el capturador para obtenerlas.';
  $('#mapLegend').innerHTML = pts.length ? `<span>${fmtMoney(sorted[0])}</span><span class="ramp"></span><span>${fmtMoney(sorted[sorted.length - 1])} por m²</span>` : '';
  setTimeout(() => map.invalidateSize(), 50);
}

/* ------------------------------------------------------------------ tablas */
const cmp = (a, b, dir) => (a == null && b == null ? 0 : a == null ? 1 : b == null ? -1 : (typeof a === 'string' ? a.localeCompare(b, 'es') : a - b) * dir);
function sortable(table, cfg, onSort) {
  table.querySelectorAll('th[data-sort]').forEach((th) => {
    th.classList.toggle('asc', cfg.sort === th.dataset.sort && cfg.dir === 1);
    th.classList.toggle('desc', cfg.sort === th.dataset.sort && cfg.dir === -1);
    th.onclick = () => { if (cfg.sort === th.dataset.sort) cfg.dir *= -1; else { cfg.sort = th.dataset.sort; cfg.dir = th.classList.contains('num') ? -1 : 1; } onSort(); };
  });
}
const posTag = (k) => {
  if (!k) return '';
  const c = POS_COLORS()[k.position] || css('--axis');
  return `<span class="tag"><i class="swatch" style="background:${c}"></i>${esc(k.position)}${k.diff != null ? ` · ${fmtPct(k.diff)}` : ''}</span>`;
};

function renderDistrictTable() {
  const rows = districtSummary(view).map((r) => ({ ...r, opp: view.filter((l) => l.district === r.district && (cls.get(l.id) || {}).positionKey === 'opp').length }));
  const maxP = Math.max(1, ...rows.map((r) => r.ppm2Median || 0));
  rows.sort((a, b) => cmp(a[D.sort], b[D.sort], D.dir));
  const t = $('#tDistricts');
  t.innerHTML = `<thead><tr><th data-sort="district">Distrito</th><th data-sort="n" class="num">Avisos</th><th data-sort="share" class="num">Participación</th><th data-sort="priceMedian" class="num">Precio mediano</th><th data-sort="ppm2Median" class="num">Precio/m² mediano</th><th class="num">P25 – P75 por m²</th><th data-sort="areaMedian" class="num">Área mediana</th><th data-sort="opp" class="num">Oportunidades</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td><button class="cell-btn" data-district="${esc(r.district)}">${esc(r.district)}</button></td><td class="num">${fmtNum(r.n)}</td><td class="num">${(r.share * 100).toFixed(1)} %</td><td class="num">${fmtMoney(r.priceMedian, undefined, true)}</td><td class="num heat"><i style="width:${Math.round((r.ppm2Median || 0) / maxP * 60)}%"></i><span>${fmtMoney(r.ppm2Median)}</span></td><td class="num muted">${fmtMoney(r.ppm2P25)} – ${fmtMoney(r.ppm2P75)}</td><td class="num">${r.areaMedian ? fmtNum(r.areaMedian) + ' m²' : '–'}</td><td class="num">${fmtNum(r.opp)}</td></tr>`).join('') + '</tbody>';
  sortable(t, D, renderDistrictTable);
  t.querySelectorAll('[data-district]').forEach((b) => (b.onclick = () => { F.districts = new Set([b.dataset.district]); buildFilterOptions(); applyFilters(); location.hash = '#resumen'; }));
}

const dealThr = () => +$('#dealThr').value / 100;

function renderDeals() {
  const all = findDeals(view, universe, dealThr());
  const deals = all.slice(0, 12);
  $('#dealsMore').innerHTML = all.length > deals.length ? `<button class="btn" id="seeAllDeals">Ver las ${fmtNum(all.length)} oportunidades en la base de datos</button>` : '';
  if ($('#seeAllDeals')) $('#seeAllDeals').onclick = () => { F.cls = 'position::Oportunidad'; buildFilterOptions(); applyFilters(); grid.focus({ base: 'view', sort: 'diff', dir: 1, filters: {} }); location.hash = '#base'; };
  $('#deals').innerHTML = deals.length ? deals.map(({ l, diff, median, n }) => {
    const href = safeUrl(l.url);
    const img = l.images && l.images[0] ? `<div class="img" style="background-image:url('${esc(l.images[0])}')"></div>` : '';
    return `<${href ? `a href="${esc(href)}" target="_blank" rel="noopener"` : 'div'} class="deal">${img}
      <div class="body"><div class="top"><span class="price">${fmtMoney(price(l))}</span><span class="delta down">${fmtPct(diff)}</span></div>
      <div class="title" title="${esc(l.title)}">${esc(l.title)}</div>
      <div class="meta">${fmtMoney(ppm2(l))} por m² · mediana de ${n} comparables: ${fmtMoney(median)}</div>
      <div class="meta">${esc(cap(l.propertyType))} · ${fmtNum(area(l))} m²${l.bedrooms != null ? ` · ${l.bedrooms} dorm.` : ''} · ${esc(l.district)}</div></div></${href ? 'a' : 'div'}>`;
  }).join('') : '<div class="card empty-msg">No hay avisos bajo el umbral con al menos 5 comparables.</div>';
}

function renderMoves() {
  const moves = priceMoves(view);
  const t = $('#tDrops');
  if (!moves.length) { t.innerHTML = '<tbody><tr><td class="empty-msg">Sin cambios de precio registrados. El historial se construye al capturar las mismas búsquedas en fechas distintas.</td></tr></tbody>'; return; }
  t.innerHTML = `<thead><tr><th>Aviso</th><th>Distrito</th><th class="num">Precio inicial</th><th class="num">Precio actual</th><th class="num">Variación</th><th class="num">Cambios</th><th>Primera captura</th></tr></thead><tbody>` +
    moves.slice(0, 200).map((m) => `<tr><td>${safeUrl(m.l.url) ? `<a class="t" href="${esc(m.l.url)}" target="_blank" rel="noopener">${esc(m.l.title)}</a>` : `<span class="t">${esc(m.l.title)}</span>`}</td><td>${esc(m.l.district)}</td><td class="num">${fmtMoney(m.first)}</td><td class="num">${fmtMoney(m.last)}</td><td class="num"><span class="delta ${m.diff < 0 ? 'down' : 'up'}">${fmtPct(m.diff, 1)}</span></td><td class="num">${m.changes}</td><td class="muted">${new Date(m.since).toLocaleDateString('es-PE')}</td></tr>`).join('') + '</tbody>';
}

/* ------------------------------------------------------------------ rentabilidad */
function renderYield() {
  // Usa venta y alquiler a la vez (ignora el selector de operación) con el resto de filtros.
  const pool = ds.listings.filter((l) => passes(l, { op: true, cls: true }));
  const rows = rentalYield(pool).filter((r) => r.nSale || r.nRent);
  const ok = rows.filter((r) => r.yield != null);
  rows.sort((a, b) => cmp(a[Y.sort], b[Y.sort], Y.dir));
  const maxY = Math.max(0.0001, ...ok.map((r) => r.yield));
  const med = stats(ok.map((r) => r.yield)).median;
  const best = [...ok].sort((a, b) => b.yield - a.yield).slice(0, 3);
  const cur = state.currency;
  $('#yieldTop').innerHTML = ok.length ? [
    ['Rentabilidad bruta mediana', `${(med * 100).toFixed(1)} %`, `${ok.length} ${ok.length === 1 ? 'distrito' : 'distritos'} con datos de venta y alquiler`],
    ['Recuperación de la inversión', `${(1 / med).toFixed(1)} años`, 'Mediana entre distritos, antes de gastos e impuestos'],
    ['Mayor rentabilidad', best.map((r) => esc(r.key)).join(' · '), best.map((r) => `${(r.yield * 100).toFixed(1)} %`).join(' · ')],
  ].map(([l, v, s]) => `<div class="kpi"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('')
    : '<div class="card empty-msg">Se necesitan al menos 5 avisos de venta y 5 de alquiler con área en un mismo distrito. Captura ambas operaciones para ver la rentabilidad.</div>';
  const t = $('#tYield');
  t.innerHTML = `<thead><tr><th data-sort="key">Distrito</th><th data-sort="saleM2" class="num">Venta ${cur}/m²</th><th data-sort="rentM2" class="num">Alquiler ${cur}/m²/mes</th><th data-sort="yield" class="num">Rentabilidad bruta anual</th><th data-sort="years" class="num">Años para recuperar</th><th data-sort="nSale" class="num">Avisos venta</th><th data-sort="nRent" class="num">Avisos alquiler</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td><button class="cell-btn" data-district="${esc(r.key)}">${esc(r.key)}</button></td><td class="num">${fmtMoney(r.saleM2)}</td><td class="num">${r.rentM2 == null ? '–' : `${cur === 'USD' ? 'US$' : 'S/'} ${fmtNum(r.rentM2, 1)}`}</td>
      <td class="num heat">${r.yield == null ? '<span class="muted">Datos insuficientes</span>' : `<i style="width:${Math.round(r.yield / maxY * 60)}%"></i><span>${(r.yield * 100).toFixed(1)} %</span>`}</td>
      <td class="num">${r.years == null ? '–' : r.years.toFixed(1)}</td><td class="num">${fmtNum(r.nSale)}</td><td class="num">${fmtNum(r.nRent)}</td></tr>`).join('') + '</tbody>';
  sortable(t, Y, renderYield);
  t.querySelectorAll('[data-district]').forEach((b) => (b.onclick = () => { F.districts = new Set([b.dataset.district]); buildFilterOptions(); applyFilters(); location.hash = '#resumen'; }));
}

function openCompare() {
  const ls = ds.listings.filter((l) => selected.has(l.id));
  const rows = [
    ['Precio', (l) => fmtMoney(price(l))], ['Área', (l) => (area(l) ? `${fmtNum(area(l))} m²` : '–')], ['Precio por m²', (l) => fmtMoney(ppm2(l))],
    ['Posición vs. mercado', (l) => posTag(cls.get(l.id))], ['Segmento', (l) => esc((cls.get(l.id) || {}).tier || '–')],
    ['Distrito', (l) => esc(l.district)], ['Dirección', (l) => esc(l.address || '–')], ['Tipo', (l) => esc(cap(l.propertyType))],
    ['Dormitorios', (l) => fmtNum(l.bedrooms)], ['Baños', (l) => fmtNum(l.bathrooms)], ['Estacionamientos', (l) => fmtNum(l.parking)],
    ['Antigüedad', (l) => (l.ageYears == null ? '–' : l.ageYears === 0 ? 'Estreno' : `${l.ageYears} años`)], ['Mantenimiento', (l) => fmtMoney(maint(l))],
    ['Días publicado', (l) => fmtNum(l.postedDays)], ['Anunciante', (l) => esc(l.publisher || '–')],
    ['Cambios de precio', (l) => Math.max(0, (l.history || []).length - 1)], ['Aviso', (l) => (safeUrl(l.url) ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">Abrir</a>` : '–')],
  ];
  $('#compareBody').innerHTML = `<table class="tbl"><thead><tr><th></th>${ls.map((l) => `<th>${esc(l.title)}</th>`).join('')}</tr></thead><tbody>${rows.map(([k, f]) => `<tr><td class="muted">${k}</td>${ls.map((l) => `<td>${f(l)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  $('#dlgCompare').showModal();
}

/* ------------------------------------------------------------------ valuación */
function renderValuatorOptions() {
  const cur = $('#vDistrict').value, curT = $('#vType').value;
  $('#vDistrict').innerHTML = topCounts(universe.filter((l) => ppm2(l)), (l) => l.district, 1000).map(([d, n]) => `<option value="${esc(d)}" ${d === cur ? 'selected' : ''}>${esc(d)} (${n})</option>`).join('');
  $('#vType').innerHTML = topCounts(universe, (l) => l.propertyType, 30).map(([t]) => `<option value="${esc(t)}" ${t === curT ? 'selected' : ''}>${esc(cap(t))}</option>`).join('');
}
function runValuation(e) {
  e && e.preventDefault();
  const areaM2 = +$('#vArea').value; if (!areaM2) return;
  const r = valuate(universe, { district: $('#vDistrict').value, type: $('#vType').value, operation: F.operation === 'all' ? null : F.operation, areaM2, beds: $('#vBeds').value === '' ? null : +$('#vBeds').value });
  const out = $('#valOut');
  if (!r) { out.innerHTML = '<p class="muted">No hay suficientes comparables en ese distrito.</p>'; return; }
  const pos = (v) => Math.max(0, Math.min(100, ((v - r.min) / (r.max - r.min || 1)) * 100));
  out.innerHTML = `
    <div class="muted">Valor estimado${F.operation === 'alquiler' ? ' (renta mensual)' : ''}</div>
    <div class="big">${fmtMoney(r.mid)}</div>
    <div class="muted">Rango probable ${fmtMoney(r.low)} – ${fmtMoney(r.high)} · ${fmtMoney(r.ppm2)} por m² · ${r.n} comparables (de ${r.pool}), ámbito: ${r.scope}</div>
    <div class="range-bar"><span class="iqr" style="left:${pos(r.low)}%;width:${pos(r.high) - pos(r.low)}%"></span><span class="mid" style="left:calc(${pos(r.mid)}% - 1px)"></span></div>
    <div class="scale"><span>Mín. ${fmtMoney(r.min, undefined, true)}</span><span>Máx. ${fmtMoney(r.max, undefined, true)}</span></div>
    <table class="tbl"><thead><tr><th>Comparable</th><th class="num">Área</th><th class="num">Dorm.</th><th class="num">Precio</th><th class="num">Precio/m²</th></tr></thead><tbody>
    ${r.comps.slice(0, 8).map((l) => `<tr><td>${safeUrl(l.url) ? `<a class="t" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title)}</a>` : `<span class="t">${esc(l.title)}</span>`}</td><td class="num">${fmtNum(area(l))} m²</td><td class="num">${fmtNum(l.bedrooms)}</td><td class="num">${fmtMoney(price(l))}</td><td class="num">${fmtMoney(ppm2(l))}</td></tr>`).join('')}</tbody></table>`;
}

/* ------------------------------------------------------------------ importación */
async function ingest(listings, runs = [], { replace = false, source = 'archivo' } = {}) {
  if (!listings.length) return toast('El archivo no contiene avisos');
  const r = mergeInto(ds, listings, { replace });
  ds.runs = [...(ds.runs || []), ...runs].slice(-300);
  const incomingIds = new Set(listings.map((l) => String(l.id)));
  const inc = ds.listings.filter((l) => incomingIds.has(l.id));
  ds.lastLoad = {
    at: new Date().toISOString(), source, received: listings.length, added: r.added, updated: r.updated, priceChanges: r.priceChanges,
    ops: topCounts(inc, (l) => l.operation, 5), types: new Set(inc.map((l) => l.propertyType)).size, districts: new Set(inc.map((l) => l.district)).size,
  };
  await saveDataset(ds);
  F.operation = null;
  render();
  location.hash = '#resumen';
  toast(`${fmtNum(listings.length)} avisos importados (${fmtNum(r.added)} nuevos, ${fmtNum(r.updated)} actualizados) y clasificados`, 5000);
  if (source !== 'Supabase') autoSync();
}

/* ------------------------------------------------------------------ almacenamiento local y sincronización */
const pendingSync = () => (ds.syncedAt ? ds.listings.filter((l) => (l.lastSeen || '') > ds.syncedAt || (l.detailScrapedAt || '') > ds.syncedAt).length : ds.listings.length);
let sbUser = null;
function renderSyncInfo() {
  const el = $('#syncInfo');
  const configured = !!SB.getConfig().url;
  const pend = pendingSync();
  $('#sbDot').classList.toggle('on', !!sbUser && pend === 0);
  if (!configured) el.innerHTML = `Supabase no configurado · los datos quedan en este navegador${ds.listings.length ? ` (<span class="pending">${fmtNum(ds.listings.length)} por subir</span>)` : ''}`;
  else if (!sbUser) el.innerHTML = `Supabase sin sesión${pend ? ` · <span class="pending">${fmtNum(pend)} avisos pendientes</span>` : ''}`;
  else el.innerHTML = pend ? `Supabase · <span class="pending">${fmtNum(pend)} avisos pendientes</span>` : `Supabase sincronizado${ds.syncedAt ? ` · ${new Date(ds.syncedAt).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}` : ''}`;
  const box = $('#storeBox');
  if (box) {
    const bytes = new Blob([JSON.stringify(ds.listings)]).size;
    box.innerHTML = `<b>${fmtNum(ds.listings.length)} avisos</b> guardados en este navegador (${(bytes / 1048576).toFixed(1)} MB), con su historial de precios. Se conservan aunque cierres la ventana, hasta que los elimines.${configured ? ` Pendientes de subir a Supabase: <b>${fmtNum(pend)}</b>.` : ' Cuando configures Supabase podrás subir todo lo acumulado con «Sincronizar».'}`;
  }
}
async function autoSync() {
  if (!SB.getConfig().url) return renderSyncInfo();
  sbUser = await SB.currentUser();
  if (!sbUser) return renderSyncInfo();
  const pend = ds.syncedAt ? ds.listings.filter((l) => (l.lastSeen || '') > ds.syncedAt || (l.detailScrapedAt || '') > ds.syncedAt) : ds.listings;
  if (!pend.length) return renderSyncInfo();
  try {
    const started = new Date().toISOString();
    await SB.push(pend);
    ds.syncedAt = started; await saveDataset(ds);
    toast(`${fmtNum(pend.length)} avisos sincronizados con Supabase`);
  } catch (e) { toast('Supabase no disponible; los datos siguen guardados localmente.', 5000); }
  renderSyncInfo();
}

function listenForCapturer() {
  window.addEventListener('message', async (ev) => {
    if (!/^https:\/\/(www\.)?urbania\.pe$/.test(ev.origin)) return;
    const d = ev.data;
    if (!d || d.kind !== 'URBANIA_EXPORT' || !Array.isArray(d.listings)) return;
    if (ev.source) ev.source.postMessage({ kind: 'URBANIA_ACK', batchId: d.batchId, count: d.listings.length }, ev.origin);
    if (seenBatches.has(d.batchId)) return;
    seenBatches.add(d.batchId);
    await ingest(d.listings, d.runs || [], { source: 'el capturador de urbania.pe' });
  });
}
async function importText(text, replace) {
  try { const { listings, runs, meta } = parseImportText(text); await ingest(listings, runs, { replace, source: describeSource(meta, 1) }); }
  catch (e) { toast('No se pudo leer el archivo: ' + e.message, 7000); }
}
function describeSource(meta, files) {
  const many = files > 1 ? `${files} archivos` : 'archivo';
  if (!meta) return `${many} importado`;
  if (meta.kind === 'CSV') return `${many} CSV`;
  if (meta.kind === 'URBANIA_EXPORT' && files > 1) return `${files} respaldos del capturador`;
  if (meta.kind === 'URBANIA_EXPORT' && meta.version) return `${files > 1 ? files + ' respaldos' : 'respaldo'} del capturador (v${meta.version}${meta.exportedAt ? `, ${new Date(meta.exportedAt).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''})`;
  return `${many} JSON`;
}
/** Importa uno o varios archivos (respaldos del capturador, JSON o CSV) en una sola carga. */
async function importFiles(fileList, replace) {
  const files = [...fileList]; if (!files.length) return;
  const all = [], runs = [], errors = [];
  let meta = null;
  toast(`Leyendo ${files.length > 1 ? files.length + ' archivos' : files[0].name}…`, 2500);
  for (const f of files) {
    try { const r = parseImportText(await f.text()); all.push(...r.listings); runs.push(...r.runs); meta = meta || r.meta; }
    catch (e) { errors.push(`${f.name}: ${e.message}`); }
  }
  if (errors.length) toast('No se pudo leer ' + errors.join(' · '), 8000);
  if (all.length) await ingest(all, runs, { replace, source: describeSource(meta, files.length - errors.length) });
  else if (!errors.length) toast('Los archivos no contienen avisos', 5000);
}

/* ------------------------------------------------------------------ exportación */
async function doExport(kind) {
  closeMenu();
  try {
    if (kind === 'csv') exportCSV(view, cls);
    else if (kind === 'json') exportJSON(ds, view);
    else if (kind === 'xlsx') { toast('Generando Excel consolidado…'); await exportXLSX(view, universe, dealThr(), cls, ds.listings, getClsAll()); }
    else if (kind === 'pdf') return setTimeout(() => window.print(), 200);
    else if (kind === 'png') exportPNGs(charts);
    else if (kind === 'summary') { await navigator.clipboard.writeText(clientSummary(view, universe, dealThr(), filtersLabel())); return toast('Resumen copiado al portapapeles'); }
    else if (kind === 'supabase') return openSettings(true);
    toast('Exportación lista');
  } catch (e) { toast('No se pudo exportar: ' + e.message, 5000); }
}
function closeMenu() { $('#exportWrap').classList.remove('open'); $('#btnExport').setAttribute('aria-expanded', 'false'); }

/* ------------------------------------------------------------------ Supabase y ajustes */
async function refreshSupabaseDot() {
  sbUser = SB.getConfig().url ? await SB.currentUser() : null;
  renderSyncInfo();
  return sbUser;
}
async function openSettings(autoPush = false) {
  const c = SB.getConfig();
  $('#sbUrl').value = c.url || ''; $('#sbKey').value = c.key || ''; $('#sbEmail').value = c.email || '';
  $('#dlgSettings').showModal();
  const user = await refreshSupabaseDot();
  const pend = pendingSync();
  $('#sbStatus').textContent = user ? `Sesión iniciada: ${user.email}.${pend ? ` Hay ${fmtNum(pend)} avisos locales pendientes de subir.` : ' Todo sincronizado.'}` : c.url ? 'Sin sesión. Solicita el enlace de acceso.' : '';
  if (autoPush && user) sbPush();
}
function saveSb() { SB.setConfig({ url: $('#sbUrl').value.trim(), key: $('#sbKey').value.trim(), email: $('#sbEmail').value.trim() }); }
async function sbPush() {
  saveSb();
  try {
    $('#sbStatus').textContent = 'Sincronizando…';
    const started = new Date().toISOString();
    const n = await SB.push(ds.listings, (i, t) => ($('#sbStatus').textContent = `Sincronizando ${fmtNum(i)} de ${fmtNum(t)}…`));
    ds.syncedAt = started; await saveDataset(ds); await refreshSupabaseDot();
    $('#sbStatus').textContent = `${fmtNum(n)} avisos sincronizados.`;
  } catch (e) { $('#sbStatus').textContent = 'Error: ' + (e.message || e); }
}
async function sbPull() {
  saveSb();
  try { $('#sbStatus').textContent = 'Descargando…'; const ls = await SB.pull(); $('#dlgSettings').close(); await ingest(ls, [], { source: 'Supabase' }); }
  catch (e) { $('#sbStatus').textContent = 'Error: ' + (e.message || e); if (!$('#dlgSettings').open) openSettings(); }
}

/* ------------------------------------------------------------------ navegación */
const TITLES = { resumen: 'Resumen del mercado', clasificacion: 'Clasificación del inventario', mercado: 'Mercado', mapa: 'Mapa de precios', distritos: 'Distritos', oportunidades: 'Oportunidades', valuacion: 'Valuación', movimientos: 'Movimientos de precio', rentabilidad: 'Rentabilidad por alquiler', base: 'Base de datos consolidada' };
function scrollSpy() {
  const obs = new IntersectionObserver((entries) => {
    const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (!vis) return;
    const id = vis.target.id;
    $$('#nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + id));
    $('#pageTitle').textContent = TITLES[id] || 'Resumen';
  }, { rootMargin: '-150px 0px -60% 0px' });
  $$('main .section').forEach((s) => obs.observe(s));
}

/* ------------------------------------------------------------------ eventos */
function bindUI() {
  $$('[data-cur]').forEach((b) => (b.onclick = () => { state.currency = b.dataset.cur; localStorage.setItem('ui-cur', state.currency); $$('[data-cur]').forEach((x) => x.classList.toggle('on', x === b)); F.pmin = F.pmax = null; $('#fPmin').value = $('#fPmax').value = ''; applyFilters(); }));
  $('#fx').onchange = () => { const v = +$('#fx').value; if (v > 1) { state.fx = v; localStorage.setItem('ui-fx', v); applyFilters(); } };
  $('#btnTheme').onclick = () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; localStorage.setItem('ui-theme', t); if (ds.listings.length) renderAll(); };

  $$('#fOperation button').forEach((b) => (b.onclick = () => { F.operation = b.dataset.v; F.type = ''; F.districts = null; F.cls = ''; buildFilterOptions(); applyFilters(); }));
  $('#fType').onchange = (e) => { F.type = e.target.value; applyFilters(); };
  $('#fClass').onchange = (e) => { F.cls = e.target.value; applyFilters(); };
  $$('#fBeds button').forEach((b) => (b.onclick = () => { F.beds.has(b.dataset.v) ? F.beds.delete(b.dataset.v) : F.beds.add(b.dataset.v); buildFilterOptions(); applyFilters(); }));
  const num = (id, key) => { $(id).oninput = debounce(() => { const v = $(id).value; F[key] = v === '' ? null : +v; applyFilters(); }, 350); };
  num('#fPmin', 'pmin'); num('#fPmax', 'pmax'); num('#fAmin', 'amin'); num('#fAmax', 'amax');
  $('#fText').oninput = debounce(() => { F.text = $('#fText').value.trim(); applyFilters(); }, 300);
  $('#fReset').onclick = () => { Object.assign(F, { type: '', districts: null, cls: '', pmin: null, pmax: null, amin: null, amax: null, text: '' }); F.beds.clear(); $$('.filters input').forEach((i) => (i.value = '')); buildFilterOptions(); applyFilters(); };
  $('#fDistrictBtn').onclick = (e) => { e.stopPropagation(); $('#fDistrictWrap').classList.toggle('open'); };
  $('#fDistrictSearch').oninput = () => buildFilterOptions();
  $('#fDistrictList').onchange = () => {
    const all = topCounts(universe, (l) => l.district, 1000).map(([d]) => d);
    if (!F.districts) F.districts = new Set(all);
    $$('#fDistrictList input').forEach((i) => (i.checked ? F.districts.add(i.value) : F.districts.delete(i.value)));
    if (F.districts.size === all.length) F.districts = null;
    buildFilterOptions(); applyFilters();
  };
  $$('[data-dd]').forEach((b) => (b.onclick = () => { F.districts = b.dataset.dd === 'all' ? null : new Set(); buildFilterOptions(); applyFilters(); }));

  $('#dealThr').oninput = debounce(() => { $('#dealThrV').textContent = $('#dealThr').value + ' %'; renderDeals(); renderKPIs(); renderCharts(); }, 120);
  $('#valForm').onsubmit = runValuation;
  $('#btnCompare').onclick = openCompare;
  grid = createGrid($('#grid'), {
    getRows: (base) => ({ all: ds.listings, view, cls: base === 'view' ? cls : getClsAll() }),
    selected,
    onSelect: (id, on) => {
      if (on) { if (selected.size >= 4) { toast('Puedes comparar hasta 4 avisos'); return false; } selected.add(id); } else selected.delete(id);
      const b = $('#btnCompare'); b.disabled = selected.size < 2; b.lastChild.textContent = `Comparar (${selected.size})`;
      return true;
    },
    onExport: async (kind, cols, shown) => {
      try { toast(kind === 'xlsx' ? 'Generando Excel…' : 'Generando CSV…'); await exportGridView(kind, cols, shown, filtersLabel()); toast('Exportación lista'); }
      catch (e) { toast('No se pudo exportar: ' + e.message, 5000); }
    },
  });

  const openImport = () => $('#dlgImport').showModal();
  $('#btnImport').onclick = openImport; $('#btnImport2').onclick = openImport;
  $('#btnPullCloud').onclick = () => (SB.getConfig().url ? sbPull() : openSettings());
  $('#dropZone').onclick = () => $('#fileInput').click();
  $('#fileInput').onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) { $('#dlgImport').close(); await importFiles(fs, $('#importReplace').checked); } };
  $('#btnPasteImport').onclick = async (e) => { const t = $('#pasteArea').value; if (!t.trim()) return; e.preventDefault(); $('#dlgImport').close(); await importText(t, $('#importReplace').checked); $('#pasteArea').value = ''; };
  let depth = 0;
  addEventListener('dragenter', (e) => { if (e.dataTransfer.types.includes('Files')) { depth++; $('#dropOverlay').hidden = false; } });
  addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('#dropOverlay').hidden = true; } });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', async (e) => { e.preventDefault(); depth = 0; $('#dropOverlay').hidden = true; if (e.dataTransfer.files.length) await importFiles(e.dataTransfer.files, false); });

  $('#btnExport').onclick = (e) => { e.stopPropagation(); const o = $('#exportWrap').classList.toggle('open'); $('#btnExport').setAttribute('aria-expanded', String(o)); };
  $$('#exportMenu [data-x]').forEach((b) => (b.onclick = () => doExport(b.dataset.x)));
  document.addEventListener('click', (e) => {
    if (!$('#exportWrap').contains(e.target)) closeMenu();
    if (!$('#fDistrictWrap').contains(e.target)) $('#fDistrictWrap').classList.remove('open');
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); $('#fDistrictWrap').classList.remove('open'); } });

  $('#btnSettings').onclick = () => openSettings();
  $('#sbLogin').onclick = async () => { saveSb(); try { await SB.sendMagicLink($('#sbEmail').value.trim()); $('#sbStatus').textContent = 'Enlace enviado. Ábrelo desde este mismo navegador.'; } catch (e) { $('#sbStatus').textContent = 'Error: ' + (e.message || e); } };
  $('#sbPush').onclick = sbPush;
  $('#sbPull').onclick = sbPull;
  $('#btnWipe').onclick = async () => { if (!confirm('¿Eliminar todos los avisos guardados en este navegador? Esta acción no afecta a Supabase.')) return; ds = { listings: [], runs: [] }; await saveDataset(ds); $('#dlgSettings').close(); render(); };
  const copySelf = async () => { await navigator.clipboard.writeText(location.origin); toast('URL copiada'); };
  $('#copySelf').onclick = copySelf; $('#copySelf2').onclick = copySelf;

  scrollSpy();
  matchMedia('print').addEventListener('change', () => Object.values(charts).forEach((c) => c.resize()));
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

init().catch((e) => { console.error(e); toast('Error al iniciar: ' + e.message, 6000); });
