// Cálculos de mercado: conversión de moneda, estadísticos robustos, oportunidades, valuación.

export const state = { currency: 'USD', fx: 3.75 };

export function toCur(amount, from, to = state.currency) {
  if (amount == null || !Number.isFinite(amount)) return null;
  if (!from || from === to) return amount;
  return from === 'USD' ? amount * state.fx : amount / state.fx;
}
export const area = (l) => l.areaBuilt || l.areaTotal || null;
export const price = (l) => toCur(l.price, l.currency);
export const ppm2 = (l) => { const p = price(l), a = area(l); return p && a && a >= 8 ? p / a : null; };
export const maint = (l) => toCur(l.maintenance, l.maintenanceCurrency || 'PEN');

export function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
export function stats(values) {
  const a = values.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return { n: 0, min: null, p25: null, median: null, p75: null, max: null, mean: null };
  return {
    n: a.length, min: a[0], max: a[a.length - 1],
    p25: quantile(a, 0.25), median: quantile(a, 0.5), p75: quantile(a, 0.75),
    mean: a.reduce((s, v) => s + v, 0) / a.length,
  };
}

export const groupKey = (l) => `${l.district || '—'}|${l.operation || '—'}|${l.propertyType || '—'}`;

/** Mediana de precio/m² por grupo comparable (distrito + operación + tipo). */
export function comparableMedians(listings) {
  const g = new Map();
  for (const l of listings) {
    const v = ppm2(l); if (!v) continue;
    const k = groupKey(l);
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(v);
  }
  const out = new Map();
  for (const [k, arr] of g) out.set(k, stats(arr));
  return out;
}

/** Avisos con precio/m² por debajo de la mediana de comparables en más de `thr` (0–1). */
export function findDeals(listings, universe, thr = 0.15, minGroup = 5) {
  const med = comparableMedians(universe);
  const res = [];
  for (const l of listings) {
    const v = ppm2(l); if (!v) continue;
    const s = med.get(groupKey(l));
    if (!s || s.n < minGroup) continue;
    // descarta errores de captura evidentes (< 30% de la mediana)
    const diff = (v - s.median) / s.median;
    if (diff <= -thr && diff > -0.7) res.push({ l, diff, median: s.median, n: s.n });
  }
  return res.sort((a, b) => a.diff - b.diff);
}

export function priceMoves(listings) {
  const out = [];
  for (const l of listings) {
    const h = (l.history || []).filter((x) => x.price);
    if (h.length < 2) continue;
    const first = toCur(h[0].price, h[0].currency), last = toCur(h[h.length - 1].price, h[h.length - 1].currency);
    if (!first || !last || first === last) continue;
    out.push({ l, first, last, diff: (last - first) / first, changes: h.length - 1, since: h[0].t });
  }
  return out.sort((a, b) => a.diff - b.diff);
}

/** Valuación por comparables: mismo distrito/tipo/operación, ponderados por similitud de área y dormitorios. */
export function valuate(universe, { district, type, operation, areaM2, beds }) {
  let pool = universe.filter((l) => ppm2(l) && l.district === district && (!type || l.propertyType === type) && (!operation || l.operation === operation));
  let scope = 'distrito y tipo';
  if (pool.length < 4) { pool = universe.filter((l) => ppm2(l) && l.district === district && (!operation || l.operation === operation)); scope = 'distrito (todos los tipos)'; }
  if (pool.length < 3) return null;
  const scored = pool.map((l) => {
    const a = area(l);
    const da = Math.abs(Math.log(a / areaM2));
    const db = beds != null && l.bedrooms != null ? Math.abs(l.bedrooms - beds) * 0.25 : 0.15;
    return { l, score: da + db };
  }).sort((a, b) => a.score - b.score);
  const comps = scored.slice(0, Math.min(12, Math.max(5, Math.round(scored.length * 0.3))));
  const s = stats(comps.map((c) => ppm2(c.l)));
  return {
    scope, n: comps.length, pool: pool.length,
    ppm2: s.median, low: s.p25 * areaM2, mid: s.median * areaM2, high: s.p75 * areaM2,
    min: s.min * areaM2, max: s.max * areaM2,
    comps: comps.map((c) => c.l),
  };
}

export function topCounts(listings, fn, limit = 10) {
  const m = new Map();
  for (const l of listings) { const k = fn(l); if (!k) continue; m.set(k, (m.get(k) || 0) + 1); }
  const arr = [...m.entries()].sort((a, b) => b[1] - a[1]);
  if (arr.length > limit) {
    const rest = arr.slice(limit - 1).reduce((s, [, v]) => s + v, 0);
    return [...arr.slice(0, limit - 1), ['Otros', rest]];
  }
  return arr;
}

export function fmtMoney(v, cur = state.currency, compact = false) {
  if (v == null || !Number.isFinite(v)) return '–';
  const sym = cur === 'USD' ? 'US$' : 'S/';
  if (compact) {
    if (Math.abs(v) >= 1e6) return `${sym} ${(v / 1e6).toFixed(v >= 1e7 ? 1 : 2)} M`;
    if (Math.abs(v) >= 1e4) return `${sym} ${(v / 1e3).toFixed(0)} k`;
  }
  return `${sym} ${Math.round(v).toLocaleString('es-PE')}`;
}
export const fmtNum = (v, d = 0) => (v == null || !Number.isFinite(v) ? '–' : v.toLocaleString('es-PE', { maximumFractionDigits: d, minimumFractionDigits: d }));
export const fmtPct = (v, d = 0) => (v == null ? '–' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(d)}%`);

/* ------------------------------------------------------------------ clasificación */
export const POSITION = [
  { key: 'opp', label: 'Oportunidad', test: (d) => d <= -0.15 },
  { key: 'below', label: 'Bajo mercado', test: (d) => d > -0.15 && d <= -0.05 },
  { key: 'market', label: 'En mercado', test: (d) => d > -0.05 && d < 0.05 },
  { key: 'above', label: 'Sobre mercado', test: (d) => d >= 0.05 && d < 0.15 },
  { key: 'high', label: 'Muy sobre mercado', test: (d) => d >= 0.15 },
];
export const TIERS = ['Económico', 'Medio', 'Medio-alto', 'Premium'];
export const FRESHNESS = [
  { label: 'Nuevo (≤ 7 días)', max: 7 }, { label: 'Reciente (8–30)', max: 30 },
  { label: 'Activo (31–90)', max: 90 }, { label: 'Estancado (> 90)', max: Infinity },
];
export const SIZES = [
  { label: '< 50 m²', max: 50 }, { label: '50–80 m²', max: 80 }, { label: '80–120 m²', max: 120 },
  { label: '120–200 m²', max: 200 }, { label: '> 200 m²', max: Infinity },
];

/**
 * Clasifica cada aviso en: posición frente a comparables, segmento de precio (cuartil de precio/m²
 * dentro de su operación y tipo), tamaño, frescura y dormitorios. Devuelve un Map id → clase.
 */
export function classify(universe) {
  const med = comparableMedians(universe);
  const tierCuts = new Map();
  const byOT = new Map();
  for (const l of universe) {
    const v = ppm2(l); if (!v) continue;
    const k = `${l.operation}|${l.propertyType}`;
    if (!byOT.has(k)) byOT.set(k, []);
    byOT.get(k).push(v);
  }
  for (const [k, arr] of byOT) {
    const s = arr.sort((a, b) => a - b);
    tierCuts.set(k, s.length >= 8 ? [quantile(s, 0.25), quantile(s, 0.5), quantile(s, 0.75)] : null);
  }
  const out = new Map();
  for (const l of universe) {
    const v = ppm2(l);
    const g = med.get(groupKey(l));
    const diff = v && g && g.n >= 5 ? (v - g.median) / g.median : null;
    const pos = diff == null ? null : POSITION.find((p) => p.test(diff));
    const cuts = tierCuts.get(`${l.operation}|${l.propertyType}`);
    const tier = v && cuts ? TIERS[cuts.filter((c) => v > c).length] : null;
    const a = area(l);
    out.set(l.id, {
      diff,
      position: pos ? pos.label : 'Sin comparables',
      positionKey: pos ? pos.key : 'none',
      tier: tier || 'Sin dato',
      size: a ? SIZES.find((s) => a < s.max).label : 'Sin dato',
      freshness: l.postedDays != null ? FRESHNESS.find((f) => l.postedDays <= f.max).label : 'Sin dato',
      beds: l.bedrooms == null ? 'Sin dato' : l.bedrooms === 0 ? 'Estudio' : l.bedrooms >= 4 ? '4+ dorm.' : `${l.bedrooms} dorm.`,
    });
  }
  return out;
}

/**
 * Rentabilidad bruta por alquiler: (precio/m² de alquiler mensual × 12) / precio/m² de venta,
 * con medianas del mismo grupo (distrito, o distrito + tipo). Solo grupos con suficientes avisos.
 */
export function rentalYield(listings, keyFn = (l) => l.district, minN = 5) {
  const g = new Map();
  for (const l of listings) {
    const k = keyFn(l); if (!k) continue;
    const v = ppm2(l); if (v == null) continue;
    if (!g.has(k)) g.set(k, { sale: [], rent: [] });
    if (l.operation === 'venta') g.get(k).sale.push(v);
    else if (l.operation === 'alquiler') g.get(k).rent.push(v);
  }
  const out = [];
  for (const [key, { sale, rent }] of g) {
    const s = stats(sale), r = stats(rent);
    const ok = s.n >= minN && r.n >= minN && s.median > 0;
    const y = ok ? (r.median * 12) / s.median : null;
    out.push({ key, saleM2: s.median, rentM2: r.median, nSale: s.n, nRent: r.n, yield: y, years: y ? 1 / y : null });
  }
  return out.sort((a, b) => (b.yield ?? -1) - (a.yield ?? -1));
}
