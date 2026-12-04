// Base de datos consolidada: hoja tipo Excel con filtro y orden en cada encabezado,
// columnas configurables, búsqueda global y exportación de la vista filtrada.
import { state, price, ppm2, area, maint, fmtMoney, fmtNum } from './analytics.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : null);
const day = (iso) => (iso ? String(iso).slice(0, 10) : null);
const round = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v));
const EMPTY = '(Vacías)';

/** Definición de columnas. type: num = rango mín/máx; list = valores tipo autofiltro de Excel. */
export function gridColumns() {
  const c = state.currency;
  return [
    { key: 'title', label: 'Aviso', type: 'list', width: 300, get: (l) => l.title || null, link: true, sticky: true },
    { key: 'operation', label: 'Operación', type: 'list', get: (l) => cap(l.operation) },
    { key: 'propertyType', label: 'Tipo', type: 'list', get: (l) => cap(l.propertyType) },
    { key: 'district', label: 'Distrito', type: 'list', get: (l) => l.district || null },
    { key: 'province', label: 'Provincia', type: 'list', get: (l) => l.province || null },
    { key: 'department', label: 'Departamento', type: 'list', get: (l) => l.department || null, hidden: true },
    { key: 'neighborhood', label: 'Urbanización / zona', type: 'list', get: (l) => l.neighborhood || null },
    { key: 'address', label: 'Dirección', type: 'list', get: (l) => l.address || null, hidden: true },
    { key: 'price', label: `Precio (${c})`, type: 'num', get: (l) => round(price(l)), money: true },
    { key: 'priceOrig', label: 'Precio publicado', type: 'num', get: (l) => l.price ?? null, hidden: true },
    { key: 'currency', label: 'Moneda publicada', type: 'list', get: (l) => l.currency || null, hidden: true },
    { key: 'area', label: 'Área (m²)', type: 'num', get: (l) => area(l) },
    { key: 'areaTotal', label: 'Área total (m²)', type: 'num', get: (l) => l.areaTotal ?? null, hidden: true },
    { key: 'areaBuilt', label: 'Área techada (m²)', type: 'num', get: (l) => l.areaBuilt ?? null, hidden: true },
    { key: 'ppm2', label: `Precio/m² (${c})`, type: 'num', get: (l) => round(ppm2(l)), money: true },
    { key: 'bedrooms', label: 'Dorm.', type: 'num', get: (l) => l.bedrooms ?? null },
    { key: 'bathrooms', label: 'Baños', type: 'num', get: (l) => l.bathrooms ?? null },
    { key: 'parking', label: 'Estac.', type: 'num', get: (l) => l.parking ?? null },
    { key: 'ageYears', label: 'Antigüedad (años)', type: 'num', get: (l) => l.ageYears ?? null, hidden: true },
    { key: 'maint', label: `Mantenimiento (${c})`, type: 'num', get: (l) => round(maint(l)), money: true },
    { key: 'position', label: 'Posición vs. mercado', type: 'list', get: (l, k) => k.position || null, tag: true },
    { key: 'diff', label: 'Dif. vs. comparables %', type: 'num', get: (l, k) => (k.diff == null ? null : +(k.diff * 100).toFixed(1)), pct: true },
    { key: 'tier', label: 'Segmento de precio', type: 'list', get: (l, k) => k.tier || null },
    { key: 'size', label: 'Tamaño', type: 'list', get: (l, k) => k.size || null, hidden: true },
    { key: 'freshness', label: 'Antigüedad del aviso', type: 'list', get: (l, k) => k.freshness || null, hidden: true },
    { key: 'postedDays', label: 'Días publicado', type: 'num', get: (l) => l.postedDays ?? null },
    { key: 'publisher', label: 'Anunciante', type: 'list', get: (l) => l.publisher || null },
    { key: 'isDevelopment', label: 'Proyecto', type: 'list', get: (l) => (l.isDevelopment ? 'Sí' : 'No'), hidden: true },
    { key: 'changes', label: 'Cambios de precio', type: 'num', get: (l) => Math.max(0, (l.history || []).length - 1), hidden: true },
    { key: 'firstSeen', label: 'Primera captura', type: 'list', get: (l) => day(l.firstSeen), hidden: true },
    { key: 'lastSeen', label: 'Última captura', type: 'list', get: (l) => day(l.lastSeen) },
    { key: 'lat', label: 'Latitud', type: 'num', get: (l) => l.lat ?? null, hidden: true, raw: true },
    { key: 'lng', label: 'Longitud', type: 'num', get: (l) => l.lng ?? null, hidden: true, raw: true },
    { key: 'id', label: 'ID', type: 'list', get: (l) => l.id, hidden: true },
    { key: 'url', label: 'URL', type: 'list', get: (l) => l.url || null, hidden: true },
  ];
}

const LS = 'ui-grid';
const POS_VAR = { 'Oportunidad': '--div-n2', 'Bajo mercado': '--div-n1', 'En mercado': '--div-0', 'Sobre mercado': '--div-p1', 'Muy sobre mercado': '--div-p2', 'Sin comparables': '--div-na' };

export function createGrid(root, { getRows, selected, onSelect, onExport }) {
  const saved = JSON.parse(localStorage.getItem(LS) || '{}');
  const G = { base: 'all', filters: {}, q: '', sort: saved.sort || 'district', dir: saved.dir || 1, page: 0, size: saved.size || 100, hidden: saved.hidden ? new Set(saved.hidden) : null };
  let cols = gridColumns();
  if (!G.hidden) G.hidden = new Set(cols.filter((c) => c.hidden).map((c) => c.key));
  let rows = [];      // [{ l, v: {key: value} }]
  let shown = [];     // filas que pasan los filtros
  let total = 0;
  const persist = () => localStorage.setItem(LS, JSON.stringify({ sort: G.sort, dir: G.dir, size: G.size, hidden: [...G.hidden] }));

  root.innerHTML = `
    <div class="g-toolbar">
      <div class="seg" data-g="base" role="group" aria-label="Base"><button data-v="all">Todos los avisos</button><button data-v="view">Con filtros del tablero</button></div>
      <label class="search"><svg class="ic"><use href="#i-search"/></svg><input type="search" data-g="q" placeholder="Buscar en todas las columnas" /></label>
      <div class="dropdown" data-g="colsWrap"><button class="btn" data-g="colsBtn"><svg class="ic"><use href="#i-layers"/></svg>Columnas</button><div class="dd-menu g-cols" data-g="colsMenu"></div></div>
      <button class="link" data-g="clear" hidden></button>
      <span class="g-count" data-g="count"></span>
      <span class="g-spacer"></span>
      <button class="btn" data-g="csv"><svg class="ic"><use href="#i-file"/></svg>CSV</button>
      <button class="btn primary" data-g="xlsx"><svg class="ic"><use href="#i-xls"/></svg>Exportar vista a Excel</button>
    </div>
    <div class="g-chips" data-g="chips"></div>
    <div class="table-wrap g-wrap"><table class="tbl g-tbl" data-g="tbl"></table></div>
    <div class="pager" data-g="pager"></div>`;
  const $g = (k) => root.querySelector(`[data-g="${k}"]`);

  /* ---------------- datos ---------------- */
  function load() {
    cols = gridColumns();
    const { all, view, cls } = getRows(G.base);
    const src = G.base === 'view' ? view : all;
    total = src.length;
    rows = src.map((l) => { const k = cls.get(l.id) || {}; const v = {}; for (const c of cols) v[c.key] = c.get(l, k); return { l, v }; });
    apply();
  }
  const matchFilter = (c, val, f) => {
    if (c.type === 'num') {
      if (f.min != null && !(val != null && val >= f.min)) return false;
      if (f.max != null && !(val != null && val <= f.max)) return false;
      if (f.blank === false && val == null) return false;
      return true;
    }
    if (f.set) return f.set.has(val == null ? EMPTY : String(val));
    if (f.q) return val != null && String(val).toLowerCase().includes(f.q.toLowerCase());
    return true;
  };
  function passes(r, skipKey) {
    for (const [key, f] of Object.entries(G.filters)) {
      if (key === skipKey) continue;
      const c = cols.find((x) => x.key === key); if (!c) continue;
      if (!matchFilter(c, r.v[key], f)) return false;
    }
    if (G.q) {
      const q = G.q.toLowerCase();
      if (!cols.some((c) => !G.hidden.has(c.key) && r.v[c.key] != null && String(r.v[c.key]).toLowerCase().includes(q))) return false;
    }
    return true;
  }
  function apply() {
    shown = rows.filter((r) => passes(r));
    const c = cols.find((x) => x.key === G.sort);
    if (c) {
      const num = c.type === 'num';
      shown.sort((a, b) => {
        const x = a.v[G.sort], y = b.v[G.sort];
        if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
        return (num ? x - y : String(x).localeCompare(String(y), 'es', { numeric: true })) * G.dir;
      });
    }
    G.page = Math.min(G.page, Math.max(0, Math.ceil(shown.length / G.size) - 1));
    draw();
  }

  /* ---------------- dibujo ---------------- */
  const visible = () => cols.filter((c) => !G.hidden.has(c.key));
  function cell(c, r) {
    const v = r.v[c.key];
    if (c.link) { const u = safeUrl(r.l.url); const t = esc(v || 'Sin título'); return u ? `<a class="t" href="${esc(u)}" target="_blank" rel="noopener" title="${t}">${t}</a>` : `<span class="t">${t}</span>`; }
    if (v == null) return '<span class="muted">–</span>';
    if (c.tag) return `<span class="tag"><i class="swatch" style="background:var(${POS_VAR[v] || '--div-na'})"></i>${esc(v)}</span>`;
    if (c.money) return fmtMoney(v);
    if (c.pct) return `<span class="delta ${v < 0 ? 'down' : v > 0 ? 'up' : ''}">${v > 0 ? '+' : ''}${fmtNum(v, 1)} %</span>`;
    if (c.raw) return String(v);
    if (c.type === 'num') return fmtNum(v, Number.isInteger(v) ? 0 : 1);
    if (c.key === 'url') { const u = safeUrl(v); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48))}…</a>` : esc(v); }
    return esc(v);
  }
  function draw() {
    const vc = visible();
    const pages = Math.max(1, Math.ceil(shown.length / G.size));
    const slice = shown.slice(G.page * G.size, (G.page + 1) * G.size);
    $g('tbl').innerHTML = `<thead><tr><th class="g-sel"></th>${vc.map((c) => {
      const f = G.filters[c.key];
      const sortCls = G.sort === c.key ? (G.dir > 0 ? 'asc' : 'desc') : '';
      return `<th class="${c.type === 'num' ? 'num' : ''} ${c.sticky ? 'g-stick' : ''}" style="${c.width ? `min-width:${c.width}px` : ''}"><div class="g-th"><button class="g-sort ${sortCls}" data-sort="${c.key}" title="Ordenar">${esc(c.label)}</button><button class="g-fbtn ${f ? 'on' : ''}" data-filter="${c.key}" title="Filtrar ${esc(c.label)}" aria-label="Filtrar ${esc(c.label)}"><svg viewBox="0 0 24 24" width="13" height="13" fill="${f ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg></button></div></th>`;
    }).join('')}</tr></thead><tbody>${slice.map((r) => `<tr><td class="g-sel"><input type="checkbox" data-sel="${esc(r.l.id)}" ${selected.has(r.l.id) ? 'checked' : ''} aria-label="Seleccionar para comparar"></td>${vc.map((c) => `<td class="${c.type === 'num' ? 'num' : ''} ${c.sticky ? 'g-stick' : ''}">${cell(c, r)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${vc.length + 1}" class="empty-msg">Ningún aviso cumple los filtros.</td></tr>`}</tbody>`;
    const nf = Object.keys(G.filters).length + (G.q ? 1 : 0);
    $g('count').textContent = `${fmtNum(shown.length)} de ${fmtNum(total)} avisos`;
    const clear = $g('clear'); clear.hidden = !nf; clear.textContent = `Quitar filtros (${nf})`;
    $g('chips').innerHTML = Object.entries(G.filters).map(([k, f]) => {
      const c = cols.find((x) => x.key === k); if (!c) return '';
      let d;
      if (c.type === 'num') d = [f.min != null ? `≥ ${fmtNum(f.min)}` : '', f.max != null ? `≤ ${fmtNum(f.max)}` : '', f.blank === false ? 'con dato' : ''].filter(Boolean).join(' y ');
      else if (f.set) d = f.set.size <= 3 ? [...f.set].join(', ') : `${f.set.size} valores`;
      else d = `contiene «${f.q}»`;
      return `<span class="chip"><b>${esc(c.label)}:</b> ${esc(d)}<button data-unf="${k}" aria-label="Quitar filtro">×</button></span>`;
    }).join('');
    root.querySelectorAll('[data-g="base"] button').forEach((b) => b.classList.toggle('on', b.dataset.v === G.base));
    $g('pager').innerHTML = `<span>${fmtNum(shown.length ? G.page * G.size + 1 : 0)}–${fmtNum(Math.min(shown.length, (G.page + 1) * G.size))} de ${fmtNum(shown.length)}</span>
      <select data-g="size" aria-label="Filas por página">${[50, 100, 250, 500].map((n) => `<option ${n === G.size ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <button class="btn sm" data-pg="-1" ${G.page === 0 ? 'disabled' : ''}>Anterior</button><span>Página ${G.page + 1} de ${pages}</span><button class="btn sm" data-pg="1" ${G.page >= pages - 1 ? 'disabled' : ''}>Siguiente</button>`;
    drawColsMenu();
  }
  function drawColsMenu() {
    $g('colsMenu').innerHTML = `<div class="dd-actions"><button class="link" data-cols="all">Mostrar todas</button><button class="link" data-cols="reset">Predeterminadas</button></div><div class="dd-list">${cols.map((c) => `<label><input type="checkbox" data-col="${c.key}" ${G.hidden.has(c.key) ? '' : 'checked'}> ${esc(c.label)}</label>`).join('')}</div>`;
  }

  /* ---------------- filtro por columna (popover) ---------------- */
  let pop = null;
  const closePop = () => { if (pop) { pop.remove(); pop = null; } };
  function openFilter(key, anchor) {
    closePop();
    const c = cols.find((x) => x.key === key);
    const f = G.filters[key] || {};
    pop = document.createElement('div');
    pop.className = 'gpop';
    let r = anchor.getBoundingClientRect();
    if (r.bottom > innerHeight - 400 || r.top < 0) { window.scrollBy({ top: r.top - 220, behavior: 'instant' }); r = anchor.getBoundingClientRect(); }
    pop.style.left = Math.max(8, Math.min(r.left - 200, innerWidth - 300)) + 'px';
    pop.style.top = (r.bottom + 6) + 'px';
    const sortLbl = c.type === 'num' ? ['Menor a mayor', 'Mayor a menor'] : ['A → Z', 'Z → A'];
    let body;
    if (c.type === 'num') {
      const vals = rows.filter((x) => passes(x, key)).map((x) => x.v[key]).filter((v) => v != null);
      const mn = vals.length ? Math.min(...vals) : null, mx = vals.length ? Math.max(...vals) : null;
      body = `<div class="gp-range"><label>Mínimo<input type="number" data-p="min" value="${f.min ?? ''}" placeholder="${mn != null ? fmtNum(mn) : ''}"></label><label>Máximo<input type="number" data-p="max" value="${f.max ?? ''}" placeholder="${mx != null ? fmtNum(mx) : ''}"></label></div>
        <label class="gp-chk"><input type="checkbox" data-p="blank" ${f.blank === false ? 'checked' : ''}> Solo avisos con dato</label>
        <p class="gp-note">${fmtNum(vals.length)} valores · rango ${mn != null ? fmtNum(mn) : '–'} a ${mx != null ? fmtNum(mx) : '–'}</p>`;
    } else {
      const counts = new Map();
      for (const x of rows) if (passes(x, key)) { const v = x.v[key] == null ? EMPTY : String(x.v[key]); counts.set(v, (counts.get(v) || 0) + 1); }
      const list = [...counts.entries()].sort((a, b) => (a[0] === EMPTY) - (b[0] === EMPTY) || b[1] - a[1] || a[0].localeCompare(b[0], 'es'));
      pop._list = list;
      body = `<input type="search" data-p="q" placeholder="Buscar valor" value="${esc(f.q || '')}">
        <div class="dd-actions"><button class="link" data-p="all">Seleccionar todo</button><button class="link" data-p="none">Ninguno</button><span class="gp-note">${fmtNum(list.length)} valores</span></div>
        <div class="dd-list gp-list" data-p="list"></div>`;
    }
    pop.innerHTML = `<div class="gp-sort"><button class="btn sm" data-p="asc">${sortLbl[0]}</button><button class="btn sm" data-p="desc">${sortLbl[1]}</button></div>${body}
      <div class="gp-foot"><button class="link" data-p="reset">Limpiar filtro</button><button class="btn sm primary" data-p="ok">Aplicar</button></div>`;
    document.body.appendChild(pop);
    const P = (k) => pop.querySelector(`[data-p="${k}"]`);
    let checked = null, touched = false;
    if (c.type !== 'num') {
      checked = new Set(f.set ? [...f.set] : pop._list.map(([v]) => v));
      const drawList = () => {
        const q = P('q').value.trim().toLowerCase();
        const items = pop._list.filter(([v]) => !q || v.toLowerCase().includes(q));
        P('list').innerHTML = items.slice(0, 400).map(([v, n]) => `<label><input type="checkbox" value="${esc(v)}" ${checked.has(v) ? 'checked' : ''}> <span class="gp-v">${esc(v)}</span> <small>${fmtNum(n)}</small></label>`).join('') +
          (items.length > 400 ? `<p class="gp-note">Se muestran 400 de ${fmtNum(items.length)}. Escribe para acotar; «Aplicar» sin marcar casillas filtra por el texto escrito.</p>` : '') +
          (!items.length ? '<p class="gp-note">Sin coincidencias.</p>' : '');
      };
      drawList();
      P('q').oninput = drawList;
      P('list').onchange = (e) => { touched = true; const v = e.target.value; e.target.checked ? checked.add(v) : checked.delete(v); };
      P('all').onclick = () => { touched = true; const q = P('q').value.trim().toLowerCase(); pop._list.forEach(([v]) => { if (!q || v.toLowerCase().includes(q)) checked.add(v); }); drawList(); };
      P('none').onclick = () => { touched = true; const q = P('q').value.trim().toLowerCase(); pop._list.forEach(([v]) => { if (!q || v.toLowerCase().includes(q)) checked.delete(v); }); drawList(); };
      setTimeout(() => P('q').focus(), 0);
    } else setTimeout(() => P('min').focus(), 0);
    const commit = () => {
      if (c.type === 'num') {
        const mn = P('min').value, mx = P('max').value, bl = P('blank').checked;
        const nf = { min: mn === '' ? null : +mn, max: mx === '' ? null : +mx, blank: bl ? false : undefined };
        if (nf.min == null && nf.max == null && nf.blank == null) delete G.filters[key]; else G.filters[key] = nf;
      } else {
        const q = P('q').value.trim();
        if (!touched && q) G.filters[key] = { q };
        else if (checked.size === pop._list.length) delete G.filters[key];
        else G.filters[key] = { set: new Set(checked) };
      }
      G.page = 0; closePop(); apply();
    };
    pop.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') closePop(); });
    P('ok').onclick = commit;
    P('reset').onclick = () => { delete G.filters[key]; closePop(); apply(); };
    P('asc').onclick = () => { G.sort = key; G.dir = 1; persist(); closePop(); apply(); };
    P('desc').onclick = () => { G.sort = key; G.dir = -1; persist(); closePop(); apply(); };
  }

  /* ---------------- eventos ---------------- */
  root.addEventListener('click', (e) => {
    const t = e.target.closest('button, a'); if (!t || !root.contains(t)) return;
    if (t.dataset.filter) { e.stopPropagation(); return openFilter(t.dataset.filter, t); }
    if (t.dataset.sort) { if (G.sort === t.dataset.sort) G.dir *= -1; else { G.sort = t.dataset.sort; G.dir = 1; } persist(); return apply(); }
    if (t.dataset.unf) { delete G.filters[t.dataset.unf]; return apply(); }
    if (t.dataset.pg) { G.page += +t.dataset.pg; draw(); root.querySelector('.g-wrap').scrollTop = 0; return; }
    if (t.dataset.v && t.closest('[data-g="base"]')) { G.base = t.dataset.v; G.page = 0; return load(); }
    if (t.dataset.cols) { G.hidden = t.dataset.cols === 'all' ? new Set() : new Set(cols.filter((c) => c.hidden).map((c) => c.key)); persist(); return draw(); }
    const g = t.dataset.g;
    if (g === 'clear') { G.filters = {}; G.q = ''; $g('q').value = ''; return apply(); }
    if (g === 'colsBtn') { e.stopPropagation(); return $g('colsWrap').classList.toggle('open'); }
    if (g === 'xlsx' || g === 'csv') return onExport(g, visible(), shown);
  });
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.col) { t.checked ? G.hidden.delete(t.dataset.col) : G.hidden.add(t.dataset.col); persist(); return draw(); }
    if (t.dataset.sel) { if (!onSelect(t.dataset.sel, t.checked)) t.checked = false; return; }
    if (t.dataset.g === 'size') { G.size = +t.value; G.page = 0; persist(); return draw(); }
  });
  let qt;
  $g('q').addEventListener('input', () => { clearTimeout(qt); qt = setTimeout(() => { G.q = $g('q').value.trim(); G.page = 0; apply(); }, 250); });
  document.addEventListener('click', (e) => {
    if (pop && !pop.contains(e.target)) closePop();
    if (!$g('colsWrap').contains(e.target)) $g('colsWrap').classList.remove('open');
  });
  addEventListener('resize', closePop);
  root.querySelector('.g-wrap').addEventListener('scroll', closePop);

  return {
    refresh: load,
    /** Muestra la base con los filtros del tablero y un orden concreto (p. ej. desde «Oportunidades»). */
    focus({ base, sort, dir, filters } = {}) {
      if (base) G.base = base; if (sort) { G.sort = sort; G.dir = dir || 1; }
      if (filters) G.filters = filters;
      G.page = 0; load();
    },
    columns: () => visible(),
    shown: () => shown,
  };
}
