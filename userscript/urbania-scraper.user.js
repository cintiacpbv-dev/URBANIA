// ==UserScript==
// @name         Urbania Intelligence · Capturador
// @namespace    https://github.com/cintiacpbv-dev/urbania
// @version      2.1.0
// @description  Captura todos los avisos de una búsqueda de urbania.pe (precios, áreas, ubicación, anunciante) y los envía clasificados al tablero de Urbania Intelligence.
// @author       Urbania Intelligence
// @match        https://urbania.pe/*
// @match        https://www.urbania.pe/*
// @icon         https://urbania.pe/favicon.ico
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      vercel.app
// @connect      raw.githubusercontent.com
// @connect      *
// @downloadURL  https://raw.githubusercontent.com/cintiacpbv-dev/urbania/HEAD/userscript/urbania-scraper.user.js
// @updateURL    https://raw.githubusercontent.com/cintiacpbv-dev/urbania/HEAD/userscript/urbania-scraper.user.js
// @supportURL   https://github.com/cintiacpbv-dev/urbania
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* =========================================================================
   * 0. CONFIGURACIÓN
   * ========================================================================= */
  // La versión sale de la cabecera (@version), que GitHub Actions incrementa en cada cambio.
  const VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '2.1.0';
  // Fuente de actualizaciones: el archivo en la rama principal de GitHub.
  const UPDATE_URL = 'https://raw.githubusercontent.com/cintiacpbv-dev/urbania/HEAD/userscript/urbania-scraper.user.js';
  const UPDATE_KEY = 'ui_update_v1';
  const UPDATE_EVERY_MS = 30 * 60 * 1000; // revisa GitHub como máximo cada 30 min
  const DB_KEY = 'ui_db_v1';
  const CFG_KEY = 'ui_cfg_v1';
  const CRAWL_KEY = 'ui_crawl_v1';

  const DEFAULT_CFG = {
    dashboardUrl: 'https://urbaniaprueba.vercel.app', // tablero desplegado en Vercel
    maxPages: 0,           // 0 = sin límite: recorre TODAS las páginas de la búsqueda
    delayMs: 1200,         // pausa entre páginas (sé amable con el servidor)
    detailLimit: 0,        // 0 = todas las fichas pendientes
    autoEnrich: false,     // abrir las fichas automáticamente al terminar una captura
    showBadges: true,      // insertar badges de precio/m² sobre cada aviso
  };

  const cfg = Object.assign({}, DEFAULT_CFG, GM_getValue(CFG_KEY, {}));
  const saveCfg = () => GM_setValue(CFG_KEY, cfg);
  // Migración v1 → v2: se eliminan los antiguos topes por defecto (30 páginas / 40 fichas)
  if ((cfg.cfgVersion || 1) < 2) {
    if (cfg.maxPages === 30) cfg.maxPages = 0;
    if (cfg.detailLimit === 40) cfg.detailLimit = 0;
    cfg.cfgVersion = 2; saveCfg();
  }
  // Migración v2 → v3: reemplaza la URL de ejemplo por el tablero desplegado
  if (cfg.cfgVersion < 3) {
    if (!cfg.dashboardUrl || /urbania-dashboard\.vercel\.app/.test(cfg.dashboardUrl)) cfg.dashboardUrl = DEFAULT_CFG.dashboardUrl;
    cfg.cfgVersion = 3; saveCfg();
  }

  /* =========================================================================
   * 1. UTILIDADES
   * ========================================================================= */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (ms) => ms + Math.round(Math.random() * ms * 0.5);
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const nowISO = () => new Date().toISOString();
  const $ = (root, sel) => { try { return root.querySelector(sel); } catch { return null; } };
  const $$ = (root, sel) => { try { return Array.from(root.querySelectorAll(sel)); } catch { return []; } };
  const txt = (el) => clean(el ? el.textContent : '');
  const abs = (href) => { try { return new URL(href, location.origin).href; } catch { return null; } };

  /** Convierte "1,250,000.50" / "1.250.000" / "120,5" a número. */
  function parseNumber(raw) {
    if (raw == null) return null;
    let s = String(raw).replace(/[^\d.,]/g, '');
    if (!s) return null;
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastDot > -1 && lastComma > -1) {
      const dec = lastDot > lastComma ? '.' : ',';
      const thou = dec === '.' ? ',' : '.';
      s = s.split(thou).join('').replace(dec, '.');
    } else if (lastComma > -1 || lastDot > -1) {
      const sep = lastComma > -1 ? ',' : '.';
      const parts = s.split(sep);
      // separador de miles si todos los grupos posteriores tienen 3 dígitos
      if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) s = parts.join('');
      else s = parts.join('.');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  }

  function detectCurrency(s) {
    if (!s) return null;
    if (/US\$|USD|U\$S|\$\s?\d|dólar|dolar/i.test(s)) return 'USD';
    if (/S\/\.?|PEN|soles?\b/i.test(s)) return 'PEN';
    return null;
  }

  /** "S/ 450,000" → {amount: 450000, currency:'PEN'} */
  function parsePrice(s) {
    s = clean(s);
    if (!s) return null;
    if (/consultar|a convenir/i.test(s)) return { amount: null, currency: null, text: s };
    const m = s.match(/(US\$|USD|U\$S|S\/\.?|PEN|\$)\s*([\d][\d.,]*)/i) || s.match(/([\d][\d.,]{3,})\s*(USD|PEN|soles|d[oó]lares)/i);
    if (!m) return null;
    const cur = detectCurrency(m[1]) || detectCurrency(m[2]) || detectCurrency(s);
    const amount = parseNumber(/\d/.test(m[2]) ? m[2] : m[1]);
    return amount ? { amount, currency: cur, text: s } : null;
  }

  function slugToTitle(slug) {
    return (slug || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  const TYPES = [
    ['departamento', /departamento|dpto|depa\b|flat|duplex|dúplex|penthouse|triplex/i],
    ['casa', /\bcasas?\b|casa de campo|chalet/i],
    ['terreno', /terreno|lote/i],
    ['oficina', /oficina/i],
    ['local comercial', /local(es)? comercial|local\b|tienda/i],
    ['local industrial', /industrial|almac[eé]n|galp[oó]n|nave/i],
    ['habitación', /habitaci[oó]n|cuarto/i],
    ['casa de playa', /playa/i],
    ['edificio', /edificio/i],
    ['estacionamiento', /cochera|estacionamiento/i],
  ];
  function inferType(...texts) {
    const t = texts.filter(Boolean).join(' ');
    // las casas de playa primero porque contienen "casa"
    if (/casa de playa/i.test(t)) return 'casa de playa';
    for (const [name, re] of TYPES) if (re.test(t)) return name;
    return null;
  }
  function inferOperation(...texts) {
    const t = texts.filter(Boolean).join(' ').toLowerCase();
    if (/alquiler|alquilar|arriendo|renta\b|\/al[a-z]*clapin|temporal/.test(t)) return 'alquiler';
    if (/venta|vender|comprar|\/ve[a-z]*clapin|traspaso/.test(t)) return 'venta';
    return null;
  }

  function idFromUrl(url) {
    const m = (url || '').match(/-(\d{5,})\.html/) || (url || '').match(/(\d{6,})/);
    return m ? m[1] : null;
  }

  /** Extrae área, dormitorios, baños, estacionamientos, antigüedad de un texto libre. */
  function parseFeatures(textOrList) {
    const items = Array.isArray(textOrList) ? textOrList.map(clean) : [clean(textOrList)];
    const out = {};
    for (const raw of items) {
      const t = raw.toLowerCase();
      let m;
      // Áreas
      const areaRe = /([\d][\d.,]*)\s*(m²|m2|mts2?|metros|m\b)\s*([a-zá-ú.]*)/gi;
      while ((m = areaRe.exec(raw))) {
        const v = parseNumber(m[1]);
        if (!v || v > 1e7) continue;
        const qual = (m[3] || '') + ' ' + t.slice(Math.max(0, m.index - 25), m.index);
        if (/cub|tech|constr|const|edif|útil|util/i.test(qual)) out.areaBuilt = out.areaBuilt || v;
        else if (/tot|terr/i.test(qual)) out.areaTotal = out.areaTotal || v;
        else out.area = out.area || v;
      }
      if ((m = t.match(/(\d+)\s*(dorm|habitac|hab\.?|rec[aá]mara|cuartos?)/))) out.bedrooms = out.bedrooms ?? +m[1];
      if ((m = t.match(/(\d+)\s*(baños?|banos?|bañ)/))) out.bathrooms = out.bathrooms ?? +m[1];
      if ((m = t.match(/(\d+)\s*(medios? baños?|1\/2 baño)/))) out.halfBathrooms = out.halfBathrooms ?? +m[1];
      if ((m = t.match(/(\d+)\s*(estac|coch|parq|garaj)/))) out.parking = out.parking ?? +m[1];
      if ((m = t.match(/(\d+)\s*(ambientes?|amb\.)/))) out.rooms = out.rooms ?? +m[1];
      if (/a estrenar|estreno|en construcci[oó]n|en planos?/.test(t)) out.ageYears = out.ageYears ?? 0;
      if ((m = t.match(/(\d+)\s*años?(\s*de antig|\s*antig)?/)) && /antig/.test(t)) out.ageYears = out.ageYears ?? +m[1];
      if ((m = t.match(/antig[üu]edad[:\s]*(\d+)/))) out.ageYears = out.ageYears ?? +m[1];
      if ((m = t.match(/piso\s*(\d+)/))) out.floor = out.floor ?? +m[1];
    }
    if (out.areaTotal == null && out.area != null) out.areaTotal = out.area;
    delete out.area;
    return out;
  }

  /** "Publicado hace 3 días" → 3 */
  function parsePostedDays(s) {
    const t = clean(s).toLowerCase();
    if (!t) return null;
    if (/publicado hoy|\bhoy\b/.test(t)) return 0;
    if (/ayer/.test(t)) return 1;
    const m = t.match(/hace\s+(más de\s+)?(\d+|un|una)\s+(minuto|hora|d[ií]a|semana|mes|año)/);
    if (!m) return null;
    const n = /un/.test(m[2]) ? 1 : +m[2];
    const mult = { minuto: 0, hora: 0, 'día': 1, 'dia': 1, semana: 7, mes: 30, 'año': 365 }[m[3]] ?? 1;
    return n * mult;
  }

  /* =========================================================================
   * 2. EXTRACCIÓN DESDE JSON EMBEBIDO (estado precargado de la plataforma)
   * ========================================================================= */
  function collectPostingObjects(root, out = [], depth = 0, seen = new Set()) {
    if (!root || typeof root !== 'object' || depth > 14 || seen.has(root)) return out;
    seen.add(root);
    if (Array.isArray(root)) { for (const x of root) collectPostingObjects(x, out, depth + 1, seen); return out; }
    if ((root.postingId || root.posting_id) && (root.priceOperationTypes || root.title || root.url)) { out.push(root); return out; }
    for (const k in root) {
      const v = root[k];
      if (v && typeof v === 'object') collectPostingObjects(v, out, depth + 1, seen);
    }
    return out;
  }

  function extractJsonBlobs(doc) {
    const blobs = [];
    for (const s of $$(doc, 'script')) {
      const code = s.textContent || '';
      if (!code || code.length < 50) continue;
      if (s.type === 'application/ld+json') {
        try { blobs.push({ kind: 'ldjson', data: JSON.parse(code) }); } catch { /* ignore */ }
        continue;
      }
      if (s.id === '__NEXT_DATA__') {
        try { blobs.push({ kind: 'next', data: JSON.parse(code) }); } catch { /* ignore */ }
        continue;
      }
      if (/postingId|__PRELOADED_STATE__|listPostings/.test(code)) {
        // Busca asignaciones tipo window.X = {...};
        const re = /(?:window\.)?([\w$]+)\s*=\s*(\{[\s\S]*?\})\s*;?\s*(?=(?:window\.|const |let |var |$))/g;
        let m, any = false;
        while ((m = re.exec(code))) {
          try { blobs.push({ kind: 'state', name: m[1], data: JSON.parse(m[2]) }); any = true; } catch { /* sigue */ }
        }
        if (!any) {
          const a = code.indexOf('{'), b = code.lastIndexOf('}');
          if (a > -1 && b > a) { try { blobs.push({ kind: 'state', data: JSON.parse(code.slice(a, b + 1)) }); } catch { /* ignore */ } }
        }
      }
    }
    return blobs;
  }

  function featureFromMain(mainFeatures) {
    const f = {};
    if (!mainFeatures) return f;
    const list = Array.isArray(mainFeatures) ? mainFeatures : Object.values(mainFeatures);
    for (const it of list) {
      if (!it) continue;
      const label = clean(it.label || it.name || '').toLowerCase();
      const v = parseNumber(it.value);
      if (v == null) continue;
      if (/total/.test(label) && /(m²|m2|superficie|área|area)/.test(label + ' ' + (it.measure || ''))) f.areaTotal = v;
      else if (/(cubierta|techada|construida|útil)/.test(label)) f.areaBuilt = v;
      else if (/(superficie|área|area)/.test(label)) f.areaTotal = f.areaTotal ?? v;
      else if (/dormitor|habitac|recámara/.test(label)) f.bedrooms = v;
      else if (/medio/.test(label) && /baño/.test(label)) f.halfBathrooms = v;
      else if (/baño/.test(label)) f.bathrooms = v;
      else if (/estacion|cochera|parqueo/.test(label)) f.parking = v;
      else if (/antig/.test(label)) f.ageYears = v;
      else if (/ambiente/.test(label)) f.rooms = v;
    }
    return f;
  }

  function fromPostingJSON(p) {
    const id = String(p.postingId || p.posting_id || p.id || '');
    if (!id) return null;
    const pot = (p.priceOperationTypes || [])[0] || {};
    const pr = (pot.prices || [])[0] || {};
    const loc = p.postingLocation || {};
    const geo = (loc.postingGeolocation && loc.postingGeolocation.geolocation) || p.geolocation || {};
    const location = loc.location || {};
    const pics = (p.visiblePictures && p.visiblePictures.pictures) || p.pictures || [];
    const url = p.url ? abs(p.url) : null;
    const feats = featureFromMain(p.mainFeatures);
    const curRaw = String(pr.currency || pr.currencyId || '');
    const currency = /USD|U\$S|\$/.test(curRaw) && !/S\//.test(curRaw) ? 'USD' : (curRaw ? 'PEN' : null);
    const title = clean(p.title || p.generatedTitle || '');
    return {
      id,
      url,
      title,
      operation: inferOperation(pot.operationType && pot.operationType.name, url, location.href),
      propertyType: (p.realEstateType && p.realEstateType.name && p.realEstateType.name.toLowerCase()) || inferType(title, url),
      price: pr.amount != null ? +pr.amount : null,
      currency,
      maintenance: p.expenses && p.expenses.amount != null ? +p.expenses.amount : null,
      maintenanceCurrency: p.expenses && p.expenses.currency ? (/USD|\$/.test(p.expenses.currency) && !/S\//.test(p.expenses.currency) ? 'USD' : 'PEN') : null,
      ...feats,
      district: clean(location.name || ''),
      city: clean((location.parent && location.parent.name) || ''),
      address: clean((loc.address && loc.address.name) || ''),
      lat: geo.latitude != null ? +geo.latitude : null,
      lng: geo.longitude != null ? +geo.longitude : null,
      publisher: clean((p.publisher && (p.publisher.name || p.publisher.publisherName)) || ''),
      publisherType: clean((p.publisher && p.publisher.premiumName) || ''),
      description: clean(p.descriptionNormalized || p.description || '').slice(0, 1500),
      images: pics.slice(0, 8).map((x) => x.url730x532 || x.url360x266 || x.resizeUrl1200x1200 || x.url).filter(Boolean),
      imageCount: pics.length || null,
      isDevelopment: !!(p.development || /DEVELOPMENT|PROYECTO/i.test(p.postingType || '')),
      highlight: clean(p.highlightLevel || p.premiumType || ''),
      _src: 'json',
    };
  }

  /* =========================================================================
   * 3. EXTRACCIÓN DESDE EL DOM (tarjetas de resultados)
   * ========================================================================= */
  const CARD_SELECTORS = [
    '[data-qa^="posting PROPERTY"]',
    '[data-qa^="posting DEVELOPMENT"]',
    '[data-qa^="posting"]',
    '[data-id][data-to-posting]',
    '[data-posting-id]',
    'div[class*="postingCard"]',
    'div[class*="PostingCard"]',
    'article[class*="posting"]',
    'article[class*="card"]',
  ];
  const LISTING_LINK = 'a[href*="/clasificado/"], a[href*="/proyecto/"], a[href*="/inmueble/"], a[href*="/propiedades/"], [data-to-posting]';
  const PRICE_RE = /(US\$|USD|S\/\.?)\s*[\d]/i;

  function findCards(doc) {
    for (const sel of CARD_SELECTORS) {
      const els = $$(doc, sel).filter((el) => PRICE_RE.test(el.textContent || '') || /consultar/i.test(el.textContent || ''));
      // evita contenedores anidados: quédate con los más internos
      const inner = els.filter((el) => !els.some((o) => o !== el && el.contains(o)));
      if (inner.length >= 1) return { cards: inner, strategy: sel };
    }
    // Fallback genérico: sube desde los enlaces de avisos hasta un contenedor con precio
    const cards = new Set();
    for (const a of $$(doc, LISTING_LINK)) {
      const href = a.getAttribute('href') || a.getAttribute('data-to-posting');
      const id = idFromUrl(href);
      if (!id) continue;
      let el = a, best = null;
      for (let i = 0; i < 10 && el && el !== doc.body; i++, el = el.parentElement) {
        if (PRICE_RE.test(el.textContent || '')) {
          const ids = new Set($$(el, LISTING_LINK).map((x) => idFromUrl(x.getAttribute('href') || x.getAttribute('data-to-posting'))).filter(Boolean));
          if (ids.size <= 1) best = el; else break;
        }
      }
      if (best) cards.add(best);
    }
    return { cards: Array.from(cards), strategy: 'heuristic' };
  }

  function byQA(card, ...names) {
    for (const n of names) {
      const el = $(card, `[data-qa="${n}"]`) || $(card, `[data-qa*="${n}"]`);
      if (el) return el;
    }
    return null;
  }
  function byClass(card, ...frags) {
    for (const f of frags) {
      const el = $(card, `[class*="${f}"]`);
      if (el) return el;
    }
    return null;
  }

  function parseCard(card, ctx) {
    const linkEl = $(card, LISTING_LINK);
    let href = card.getAttribute('data-to-posting') || (linkEl && (linkEl.getAttribute('href') || linkEl.getAttribute('data-to-posting')));
    const url = href ? abs(href) : null;
    const id = card.getAttribute('data-id') || card.getAttribute('data-posting-id') || idFromUrl(url);
    if (!id) return null;

    const fullText = clean(card.innerText || card.textContent);

    // Precio
    const priceEl = byQA(card, 'POSTING_CARD_PRICE') || byClass(card, 'price', 'Price', 'precio');
    let price = parsePrice(txt(priceEl)) || parsePrice((fullText.match(/(US\$|USD|S\/\.?)\s*[\d][\d.,]*/i) || [''])[0]);

    // Mantenimiento / expensas
    const expEl = byQA(card, 'expensas', 'POSTING_CARD_EXPENSES') || byClass(card, 'expens', 'Expens', 'mantenim');
    let maintenance = null, maintenanceCurrency = null;
    const expText = txt(expEl) || (fullText.match(/(mantenimiento|mant\.|expensas?)[^\d]{0,15}((US\$|USD|S\/\.?)?\s*[\d][\d.,]*)/i) || [])[0] || '';
    if (expText) {
      const ep = parsePrice(expText) || { amount: parseNumber(expText), currency: detectCurrency(expText) };
      if (ep && ep.amount) { maintenance = ep.amount; maintenanceCurrency = ep.currency || 'PEN'; }
    }

    // Ubicación
    const locEl = byQA(card, 'POSTING_CARD_LOCATION') || byClass(card, 'location-location', 'LocationLocation', 'postingLocation', 'location');
    const addrEl = byClass(card, 'location-address', 'LocationAddress', 'postingAddress', 'address');
    const locText = txt(locEl);
    const parts = locText.split(',').map(clean).filter(Boolean);
    const district = parts[0] || '';
    const city = parts.length > 1 ? parts[parts.length - 1] : '';

    // Características
    const featEl = byQA(card, 'POSTING_CARD_FEATURES') || byClass(card, 'main-features', 'MainFeatures', 'postingMainFeatures', 'features', 'Features');
    const featItems = featEl ? $$(featEl, 'span, li').map(txt).filter(Boolean) : [];
    const feats = parseFeatures(featItems.length ? featItems : fullText);

    const titleEl = byQA(card, 'POSTING_CARD_TITLE') || $(card, '[class*="itle"]:not([data-qa])') || $(card, 'h2:not([data-qa]), h3:not([data-qa])');
    const descEl = byQA(card, 'POSTING_CARD_DESCRIPTION') || byClass(card, 'description', 'Description');
    const pubEl = byQA(card, 'POSTING_CARD_PUBLISHER') || byClass(card, 'publisher', 'Publisher', 'logo');
    const pubImg = pubEl ? ($(pubEl, 'img') || pubEl) : $(card, 'img[alt*="logo" i], img[src*="logo"]');
    const dateEl = byQA(card, 'POSTING_CARD_DATE') || byClass(card, 'publication', 'Publication', 'date');
    const imgs = $$(card, 'img').map((i) => i.getAttribute('src') || i.getAttribute('data-src') || i.getAttribute('data-flickity-lazyload')).filter((s) => s && /^https?:/.test(s) && !/logo/i.test(s));
    const highlight = card.getAttribute('data-qa') && /SUPER|DESTACADO|PREMIUM|HIGH/i.test(card.className + ' ' + fullText.slice(0, 80)) ? 'destacado' : '';

    const descr = txt(descEl);
    // prioridad: título y URL del aviso; después la descripción y, al final, la búsqueda
    const pType = inferType(txt(titleEl), url) || inferType(descr.slice(0, 120)) || inferType(ctx.searchUrl);
    const title = clean(txt(titleEl)) ||
      [pType ? pType[0].toUpperCase() + pType.slice(1) : 'Inmueble', feats.bedrooms != null ? `${feats.bedrooms} dorm.` : '', district ? `en ${district}` : ''].filter(Boolean).join(' ');

    return {
      id: String(id),
      url,
      title,
      operation: inferOperation(url, ctx.searchUrl, fullText.slice(0, 200)),
      propertyType: pType,
      price: price ? price.amount : null,
      currency: price ? (price.currency || 'PEN') : null,
      maintenance, maintenanceCurrency,
      ...feats,
      district, city,
      address: txt(addrEl),
      publisher: clean((pubImg && (pubImg.getAttribute && (pubImg.getAttribute('alt') || pubImg.getAttribute('title')))) || ''),
      description: descr.slice(0, 1500),
      images: Array.from(new Set(imgs)).slice(0, 8),
      imageCount: imgs.length || null,
      postedDays: parsePostedDays(txt(dateEl) || (fullText.match(/publicad[oa][^.|]{0,30}/i) || [''])[0]),
      isDevelopment: /DEVELOPMENT|proyecto/i.test((card.getAttribute('data-qa') || '') + ' ' + (url || '')),
      highlight,
      _src: 'dom',
    };
  }

  function mergeListing(a, b) {
    if (!a) return b; if (!b) return a;
    const out = { ...a };
    for (const k of Object.keys(b)) {
      const v = b[k];
      const empty = out[k] == null || out[k] === '' || (Array.isArray(out[k]) && !out[k].length);
      if (empty && v != null && v !== '') out[k] = v;
    }
    return out;
  }

  /** Extrae todos los avisos de un documento (página viva o HTML descargado). */
  function scrapeDocument(doc, pageUrl) {
    const ctx = { searchUrl: pageUrl || location.href };
    const map = new Map();
    // 1) JSON embebido
    let jsonCount = 0;
    for (const blob of extractJsonBlobs(doc)) {
      for (const p of collectPostingObjects(blob.data)) {
        const l = fromPostingJSON(p);
        if (l) { map.set(l.id, mergeListing(map.get(l.id), l)); jsonCount++; }
      }
    }
    // 2) DOM
    const { cards, strategy } = findCards(doc);
    for (const c of cards) {
      try {
        const l = parseCard(c, ctx);
        if (l) map.set(l.id, mergeListing(map.get(l.id), l));
      } catch (e) { console.warn('[UI] tarjeta no parseada', e); }
    }
    const now = nowISO();
    const searchOp = inferOperation(ctx.searchUrl);
    const searchType = inferType(ctx.searchUrl);
    const listings = Array.from(map.values()).map((l) => ({
      ...l,
      operation: l.operation || searchOp,
      propertyType: l.propertyType || searchType,
      searchUrl: ctx.searchUrl,
      scrapedAt: now,
      source: 'urbania.pe',
    }));
    return { listings, meta: { strategy, jsonCount, domCount: cards.length, total: readTotal(doc) } };
  }

  function readTotal(doc) {
    const h = $(doc, 'h1') || byQA(doc, 'result-total');
    const m = txt(h).match(/([\d.,]+)\s+(inmuebles|propiedades|departamentos|casas|terrenos|oficinas|locales|resultados|avisos)/i);
    return m ? parseNumber(m[1]) : null;
  }

  /* =========================================================================
   * 4. FICHA DE DETALLE (coordenadas, antigüedad, descripción completa)
   * ========================================================================= */
  function scrapeDetail(doc, html) {
    const out = {};
    const pick = (re) => { const m = html.match(re); return m ? +m[1] : null; };
    out.lat = pick(/"latitude"\s*:\s*"?(-?\d{1,2}\.\d+)/) ?? pick(/mapLatOf\s*=\s*["']?(-?\d{1,2}\.\d+)/) ?? pick(/data-lat(?:itude)?=["'](-?\d{1,2}\.\d+)/) ?? pick(/center=(-?\d{1,2}\.\d+)%2C/) ?? pick(/[?&]q=(-?\d{1,2}\.\d+),/);
    out.lng = pick(/"longitude"\s*:\s*"?(-?\d{1,3}\.\d+)/) ?? pick(/mapLngOf\s*=\s*["']?(-?\d{1,3}\.\d+)/) ?? pick(/data-l(?:ng|on|ongitude)=["'](-?\d{1,3}\.\d+)/) ?? pick(/center=-?\d{1,2}\.\d+%2C(-?\d{1,3}\.\d+)/) ?? pick(/[?&]q=-?\d{1,2}\.\d+,(-?\d{1,3}\.\d+)/);
    // Sanidad para Perú
    if (!(out.lat < 1 && out.lat > -19 && out.lng < -68 && out.lng > -82)) { delete out.lat; delete out.lng; }

    const featBox = $(doc, '#section-icon-features-property') || $(doc, '[class*="icon-features"]') || $(doc, '[class*="section-main-features"]') || $(doc, '[class*="features"]');
    const featItems = featBox ? $$(featBox, 'li, span').map(txt) : [];
    Object.assign(out, parseFeatures(featItems.length ? featItems : txt($(doc, 'main') || doc.body).slice(0, 4000)));

    const desc = $(doc, '#longDescription') || $(doc, '[class*="description"]') || $(doc, '[data-qa*="DESCRIPTION"]');
    if (desc) out.description = txt(desc).slice(0, 3000);
    const pub = $(doc, '[class*="publisher"] h3, [data-qa*="PUBLISHER"] h3, [class*="publisher-name"]');
    if (pub) out.publisher = txt(pub);
    const date = txt($(doc, '[class*="antiquity"], [class*="userViews"], [class*="publication"]')) || (html.match(/Publicado\s+hace[^<"]{0,30}/i) || [''])[0];
    const d = parsePostedDays(date); if (d != null) out.postedDays = d;
    const views = html.match(/(\d[\d.,]*)\s+visualizaciones/i); if (views) out.views = parseNumber(views[1]);
    const amen = $$(doc, '[class*="amenit"] li, [class*="general-section"] li, #reactGeneralFeatures li').map(txt).filter(Boolean);
    if (amen.length) out.amenities = Array.from(new Set(amen)).slice(0, 40);

    for (const blob of extractJsonBlobs(doc)) {
      const arr = [].concat(blob.data);
      for (const j of arr) {
        if (!j || typeof j !== 'object') continue;
        const geo = j.geo || (j.address && j.address.geo);
        if (geo && geo.latitude && out.lat == null) { out.lat = +geo.latitude; out.lng = +geo.longitude; }
        if (j.floorSize && j.floorSize.value && out.areaTotal == null) out.areaTotal = parseNumber(j.floorSize.value);
        if (j.numberOfRooms && out.bedrooms == null) out.bedrooms = parseNumber(j.numberOfRooms);
      }
    }
    out.detailScrapedAt = nowISO();
    return out;
  }

  /* =========================================================================
   * 5. BASE DE DATOS LOCAL (GM storage) + historial de precios
   * ========================================================================= */
  function loadDB() { return GM_getValue(DB_KEY, { listings: {}, runs: [] }); }
  function saveDB(db) { GM_setValue(DB_KEY, db); }

  function upsert(listings) {
    const db = loadDB();
    let added = 0, updated = 0, priceChanges = 0;
    for (const l of listings) {
      const prev = db.listings[l.id];
      if (!prev) {
        db.listings[l.id] = { ...l, firstSeen: l.scrapedAt, lastSeen: l.scrapedAt, history: l.price ? [{ t: l.scrapedAt, price: l.price, currency: l.currency }] : [] };
        added++;
      } else {
        const merged = mergeListing({ ...l, firstSeen: prev.firstSeen, history: prev.history || [] }, prev);
        // los valores nuevos tienen prioridad en campos volátiles
        for (const k of ['price', 'currency', 'maintenance', 'title', 'highlight', 'postedDays', 'images']) if (l[k] != null && l[k] !== '') merged[k] = l[k];
        merged.lastSeen = l.scrapedAt;
        const last = merged.history[merged.history.length - 1];
        if (l.price && (!last || last.price !== l.price || last.currency !== l.currency)) {
          merged.history.push({ t: l.scrapedAt, price: l.price, currency: l.currency });
          if (last) priceChanges++;
        }
        db.listings[l.id] = merged;
        updated++;
      }
    }
    saveDB(db);
    return { added, updated, priceChanges, total: Object.keys(db.listings).length };
  }

  function patchListing(id, patch) {
    const db = loadDB();
    if (db.listings[id]) { db.listings[id] = { ...db.listings[id], ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v != null && v !== '')) }; saveDB(db); }
  }

  function logRun(run) {
    const db = loadDB();
    db.runs = (db.runs || []).concat([{ ...run, at: nowISO() }]).slice(-100);
    saveDB(db);
  }

  /* =========================================================================
   * 6. PAGINACIÓN
   * ========================================================================= */
  function nextPageUrl(doc, currentUrl, nextNum) {
    const cand = $(doc, '[data-qa="PAGING_NEXT"]') || $(doc, 'a[rel="next"]') || $(doc, 'link[rel="next"]') ||
      $$(doc, 'a').find((a) => /^(siguiente|›|»|>)$/i.test(txt(a)) || /next|siguiente/i.test(a.getAttribute('aria-label') || ''));
    const href = cand && (cand.getAttribute('href') || cand.getAttribute('data-to'));
    if (href && href !== '#') return abs(href);
    const numbered = $(doc, `[data-qa="PAGING_${nextNum}"]`) || $$(doc, 'a').find((a) => txt(a) === String(nextNum) && /pagina|page/i.test(a.getAttribute('href') || ''));
    if (numbered && numbered.getAttribute('href')) return abs(numbered.getAttribute('href'));
    // construcción manual
    const u = new URL(currentUrl);
    if (/-pagina-\d+/.test(u.pathname)) u.pathname = u.pathname.replace(/-pagina-\d+/, `-pagina-${nextNum}`);
    else if (/\.html$/.test(u.pathname)) u.pathname = u.pathname.replace(/\.html$/, `-pagina-${nextNum}.html`);
    else u.searchParams.set('page', nextNum);
    return u.href;
  }

  /** Descarga con reintentos y espera progresiva ante bloqueos temporales (429/403/5xx/red). */
  async function fetchDoc(url, tries = 4) {
    let wait = Math.max(3000, cfg.delayMs * 3);
    for (let i = 1; ; i++) {
      try {
        const res = await fetch(url, { credentials: 'include', headers: { 'Accept': 'text/html' } });
        if (res.status === 404) throw Object.assign(new Error('HTTP 404'), { fatal: true });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const html = await res.text();
        if (/<title>\s*(Just a moment|Attention Required)/i.test(html)) throw new Error('verificación de Cloudflare');
        return { doc: new DOMParser().parseFromString(html, 'text/html'), html };
      } catch (e) {
        if (e.fatal || i >= tries || abortFlag) throw e;
        ui.toast(`${e.message}: reintento ${i} de ${tries - 1} en ${Math.round(wait / 1000)} s`, 'warn');
        await sleep(wait);
        wait *= 2;
      }
    }
  }

  let abortFlag = false;
  let busy = false;
  const RESUME_KEY = 'ui_resume_v1';
  const QUEUE_KEY = 'ui_queue_v1';
  const pageLimit = () => (cfg.maxPages > 0 ? cfg.maxPages : Infinity);
  const fmtDur = (ms) => { const m = Math.round(ms / 60000); return m < 1 ? 'menos de 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

  /**
   * Recorre TODAS las páginas de una búsqueda (sin tope si maxPages = 0).
   * Guarda el progreso tras cada página para poder reanudar si se corta.
   */
  async function captureSearch(startUrl, opts = {}) {
    abortFlag = false;
    const t0 = Date.now();
    let url, page, doc, added = 0, emptyStreak = 0, dynamic = false;
    const seen = new Set();
    const resume = opts.resume;
    if (resume) {
      ({ page } = resume); url = resume.url; added = resume.added || 0;
      ui.progress(`Reanudando en la página ${page + 1}…`, 0);
      doc = (await fetchDoc(url)).doc;
    } else if (startUrl === location.href) {
      url = startUrl; page = 1; doc = document;
    } else {
      url = startUrl; page = 1; doc = (await fetchDoc(startUrl)).doc;
    }
    if (!resume) {
      const first = scrapeDocument(doc, url);
      first.listings.forEach((l) => seen.add(l.id));
      added += upsert(first.listings).added;
    }
    const total = readTotal(doc);
    const perPage = Math.max(1, findCards(doc).cards.length || 20);
    const estPages = total ? Math.ceil(total / perPage) : null;
    const label = opts.label ? `${opts.label} · ` : '';
    const report = () => {
      const avg = (Date.now() - t0) / Math.max(1, page - (resume ? resume.page : 0));
      const goal = Math.min(pageLimit(), estPages || Infinity);
      const eta = Number.isFinite(goal) ? ` · tiempo restante: ${fmtDur(avg * (goal - page))}` : '';
      ui.refresh();
      ui.progress(`${label}Página ${page}${estPages ? '/' + Math.min(estPages, pageLimit()) : ''} · ${seen.size} avisos${total ? ' de ~' + total.toLocaleString('es-PE') : ''}${eta}`, Number.isFinite(goal) ? page / goal : 0.5);
    };
    report();
    while (page < pageLimit() && !abortFlag) {
      const nxt = nextPageUrl(doc, url, page + 1);
      if (!nxt || nxt === url) break;
      await sleep(jitter(cfg.delayMs));
      let res;
      try { res = await fetchDoc(nxt); }
      catch (e) {
        if (!e.fatal) ui.toast(`Captura interrumpida en la página ${page + 1} (${e.message}). Vuelve a pulsar «Capturar» para reanudar.`, 'warn');
        else GM_deleteValue(RESUME_KEY);
        break;
      }
      const { listings } = scrapeDocument(res.doc, nxt);
      if (!listings.length) {
        if (page === 1) dynamic = true;
        GM_deleteValue(RESUME_KEY);
        break;
      }
      const fresh = listings.filter((l) => !seen.has(l.id));
      if (!fresh.length) { if (++emptyStreak >= 2) { GM_deleteValue(RESUME_KEY); break; } } else emptyStreak = 0;
      fresh.forEach((l) => seen.add(l.id));
      added += upsert(listings).added;
      page++; url = nxt; doc = res.doc;
      GM_setValue(RESUME_KEY, { startUrl: opts.startKey || startUrl, url, page, added, at: nowISO() });
      report();
    }
    if (!abortFlag) GM_deleteValue(RESUME_KEY);
    logRun({ type: 'fetch-all', pages: page, found: seen.size, added, url: startUrl, total });
    return { pages: page, found: seen.size, added, total, aborted: abortFlag, dynamic };
  }

  async function runExclusive(fn) {
    if (busy) { ui.toast('Ya hay una captura en curso.', 'warn'); return null; }
    busy = true;
    ui.setBusy(true);
    try { return await fn(); } finally { busy = false; ui.setBusy(false); ui.progress(null); injectBadges(true); ui.refresh(); }
  }

  /** Captura la búsqueda actual completa (con opción de reanudar) o la cola pendiente. */
  async function captureAll() {
    const queue = GM_getValue(QUEUE_KEY, []).filter((x) => !x.done);
    if (queue.length) return captureQueue();
    const resume = GM_getValue(RESUME_KEY, null);
    let r;
    if (resume && resume.startUrl === location.href && confirm(`Hay una captura sin terminar de esta búsqueda (página ${resume.page}).\n\nAceptar: reanudar desde ahí.\nCancelar: empezar de nuevo.`)) {
      r = await captureSearch(location.href, { resume });
    } else {
      GM_deleteValue(RESUME_KEY);
      r = await captureSearch(location.href);
    }
    if (r.dynamic) return { ...r, needsCrawl: true };
    const short = r.total && r.found < r.total * 0.9;
    ui.toast(`${fmt(r.found)} avisos capturados en ${r.pages} páginas (${fmt(r.added)} nuevos).${short ? ` El sitio anuncia ${fmt(r.total)}: divide la búsqueda (por distrito o rango de precio) y usa la cola para completar.` : ''}`, short ? 'warn' : 'ok');
    return r;
  }

  async function captureQueue() {
    const q = GM_getValue(QUEUE_KEY, []);
    const pending = q.filter((x) => !x.done);
    let found = 0, added = 0, i = 0;
    for (const item of pending) {
      if (abortFlag) break;
      i++;
      try {
        const r = await captureSearch(item.url, { label: `Búsqueda ${i} de ${pending.length}`, startKey: item.url });
        found += r.found; added += r.added;
        if (!r.aborted) { item.done = true; item.found = r.found; item.at = nowISO(); GM_setValue(QUEUE_KEY, q); }
      } catch (e) { ui.toast(`Búsqueda ${i}: ${e.message}`, 'warn'); }
      await sleep(jitter(cfg.delayMs));
    }
    ui.toast(`Cola completada: ${fmt(found)} avisos (${fmt(added)} nuevos).`, 'ok');
    return { found, added, aborted: abortFlag };
  }

  /** Flujo principal: capturar todo → (fichas) → enviar al tablero clasificado. */
  function captureAndSend() {
    const win = openDashWindow();
    runExclusive(async () => {
      const r = await captureAll();
      if (r && r.needsCrawl) {
        dashMessage('La página requiere recorrido por navegación. Continúa en la pestaña de urbania.pe.');
        return startCrawl({ sendAfter: true });
      }
      if (abortFlag) { dashMessage('Captura detenida. Puedes enviar lo capturado desde el panel.'); return; }
      if (cfg.autoEnrich) await enrichLoop();
      if (abortFlag) { dashMessage('Captura detenida. Puedes enviar lo capturado desde el panel.'); return; }
      await sendToDashboard(win);
    });
  }
  function captureOnly() {
    runExclusive(async () => {
      const r = await captureAll();
      if (r && r.needsCrawl) return startCrawl({ sendAfter: false });
      if (!abortFlag && cfg.autoEnrich) await enrichLoop();
    });
  }

  /* Cola de búsquedas: para cubrir el 100 % cuando el sitio limita la paginación. */
  function queueAdd() {
    const q = GM_getValue(QUEUE_KEY, []);
    if (q.some((x) => x.url === location.href && !x.done)) return ui.toast('Esta búsqueda ya está en la cola.', 'warn');
    q.push({ url: location.href, title: clean(document.title).slice(0, 80), total: readTotal(document), done: false });
    GM_setValue(QUEUE_KEY, q);
    ui.toast(`Búsqueda añadida a la cola (${q.filter((x) => !x.done).length} pendientes).`, 'ok');
    ui.refresh();
  }
  function queueClear() { GM_setValue(QUEUE_KEY, []); ui.refresh(); }

  /* Recorrido por navegación (respaldo cuando las páginas se generan en el navegador). */
  function startCrawl(opts = {}) {
    GM_setValue(CRAWL_KEY, { active: true, page: 1, maxPages: cfg.maxPages > 0 ? cfg.maxPages : 0, startUrl: location.href, found: 0, added: 0, sendAfter: !!opts.sendAfter });
    crawlStep();
  }
  function stopCrawl(msg) {
    const st = GM_getValue(CRAWL_KEY, null);
    GM_deleteValue(CRAWL_KEY);
    if (st) logRun({ type: 'crawl', pages: st.page, found: st.found, added: st.added, url: st.startUrl });
    ui.progress(null);
    ui.setBusy(false);
    if (msg) ui.toast(msg, 'ok');
    if (st && st.sendAfter) ui.highlightSend();
    ui.refresh();
  }
  async function crawlStep() {
    const st = GM_getValue(CRAWL_KEY, null);
    if (!st || !st.active) return;
    ui.setBusy(true);
    await waitForCards(8000);
    await autoScroll();
    const { listings } = scrapeDocument(document, location.href);
    const r = upsert(listings);
    st.found += listings.length; st.added += r.added;
    const lim = st.maxPages > 0 ? st.maxPages : Infinity;
    ui.progress(`Recorrido por navegación · página ${st.page} · ${fmt(st.found)} avisos`, Number.isFinite(lim) ? st.page / lim : 0.5);
    if (!listings.length || st.page >= lim) { GM_setValue(CRAWL_KEY, st); return stopCrawl(`Recorrido terminado: ${fmt(st.found)} avisos (${fmt(st.added)} nuevos).`); }
    const nxt = nextPageUrl(document, location.href, st.page + 1);
    if (!nxt || nxt === location.href) { GM_setValue(CRAWL_KEY, st); return stopCrawl(`Recorrido terminado: ${fmt(st.found)} avisos (${fmt(st.added)} nuevos).`); }
    st.page++;
    GM_setValue(CRAWL_KEY, st);
    await sleep(jitter(cfg.delayMs));
    if (GM_getValue(CRAWL_KEY, null)) location.href = nxt;
  }

  function waitForCards(timeout) {
    return new Promise((resolve) => {
      if (findCards(document).cards.length) return resolve(true);
      const obs = new MutationObserver(() => { if (findCards(document).cards.length) { obs.disconnect(); resolve(true); } });
      obs.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => { obs.disconnect(); resolve(false); }, timeout);
    });
  }
  async function autoScroll() {
    const h = () => document.documentElement.scrollHeight;
    for (let y = 0; y < h(); y += 900) { window.scrollTo(0, y); await sleep(120); }
    window.scrollTo(0, 0);
  }

  /** Abre la ficha de cada aviso pendiente (todas si detailLimit = 0). Guarda por lotes y reintenta errores. */
  async function enrichLoop() {
    abortFlag = false;
    const db = loadDB();
    let todo = Object.values(db.listings).filter((l) => l.url && (!l.detailScrapedAt || (l.detailError && (l.detailTries || 0) < 3)));
    if (cfg.detailLimit > 0) todo = todo.slice(0, cfg.detailLimit);
    if (!todo.length) return;
    const t0 = Date.now();
    let i = 0, geo = 0, errors = 0;
    const pending = {};
    const flush = () => {
      const fresh = loadDB();
      for (const [id, patch] of Object.entries(pending)) if (fresh.listings[id]) fresh.listings[id] = { ...fresh.listings[id], ...patch };
      saveDB(fresh);
      for (const k of Object.keys(pending)) delete pending[k];
    };
    for (const l of todo) {
      if (abortFlag) break;
      i++;
      ui.progress(`Fichas ${fmt(i)} de ${fmt(todo.length)} · ${fmt(geo)} con coordenadas · tiempo restante: ${fmtDur(((Date.now() - t0) / i) * (todo.length - i))}`, i / todo.length);
      try {
        const { doc, html } = await fetchDoc(l.url, 3);
        const d = scrapeDetail(doc, html);
        if (d.lat) geo++;
        pending[l.id] = { ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null && v !== '')), detailError: null };
      } catch (e) {
        errors++;
        pending[l.id] = { detailScrapedAt: nowISO(), detailError: e.message, detailTries: (l.detailTries || 0) + 1 };
      }
      if (i % 10 === 0) { flush(); ui.refresh(); }
      await sleep(jitter(cfg.delayMs));
    }
    flush();
    ui.toast(`${fmt(i)} fichas procesadas · ${fmt(geo)} con coordenadas${errors ? ` · ${errors} con error (se reintentarán)` : ''}.`, 'ok');
  }

  /* =========================================================================
   * 7. ENVÍO AL TABLERO
   * ========================================================================= */
  const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString('es-PE'));
  function allListings() { return Object.values(loadDB().listings); }

  function download(name, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  function exportPayload() {
    const db = loadDB();
    return { kind: 'URBANIA_EXPORT', version: VERSION, exportedAt: nowISO(), batchId: Math.random().toString(36).slice(2), listings: Object.values(db.listings), runs: db.runs || [] };
  }

  /* Ventana del tablero: se abre en el clic (evita el bloqueo de ventanas emergentes) y muestra el progreso. */
  let dashWin = null;
  const LOADING_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Urbania Intelligence · Preparando datos</title>
<style>body{margin:0;font:14px/1.5 Inter,system-ui,sans-serif;background:#f5f6f8;color:#101828;display:grid;place-items:center;height:100vh}
.c{width:min(440px,90vw);background:#fff;border:1px solid #e4e7ec;border-radius:12px;padding:28px;box-shadow:0 8px 24px rgba(16,24,40,.08)}
h1{font-size:16px;margin:0 0 4px}p{margin:0;color:#5d6b82;font-size:13px}.b{height:6px;background:#eceef2;border-radius:3px;margin:18px 0 10px;overflow:hidden}
.b i{display:block;height:100%;width:2%;background:#101828;transition:width .3s}</style></head>
<body><div class="c"><h1>Preparando datos para el tablero</h1><p id="m">Iniciando la captura en urbania.pe…</p><div class="b"><i id="b"></i></div><p>No cierres esta ventana: los avisos se cargarán aquí automáticamente al terminar.</p></div></body></html>`;
  function openDashWindow() {
    let w = null;
    try { w = window.open('', 'urbania-dashboard'); } catch { /* bloqueada */ }
    if (!w) { ui.toast('El navegador bloqueó la ventana del tablero. Permite ventanas emergentes para urbania.pe.', 'warn'); return null; }
    try { if (w.location.href === 'about:blank') { w.document.open(); w.document.write(LOADING_HTML); w.document.close(); } } catch { /* ya muestra el tablero */ }
    dashWin = w;
    try { window.focus(); } catch { /* sin efecto */ }
    return w;
  }
  function dashProgress(msg, frac) {
    if (!dashWin || dashWin.closed) return;
    try { dashWin.document.getElementById('m').textContent = msg; if (frac != null) dashWin.document.getElementById('b').style.width = Math.max(2, Math.min(100, frac * 100)) + '%'; } catch { /* otro origen */ }
  }
  const dashMessage = (msg) => dashProgress(msg, null);

  /** Comprueba que la URL configurada responde con el tablero (detecta 404 de Vercel). */
  function checkDashboard(url) {
    return new Promise((resolve) => {
      if (typeof GM_xmlhttpRequest !== 'function') return resolve({ ok: true, unknown: true });
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 12000,
        onload: (r) => {
          const vercelErr = /x-vercel-error:\s*(\S+)/i.exec(r.responseHeaders || '');
          if (r.status === 404 || vercelErr) return resolve({ ok: false, reason: `la dirección no tiene un despliegue activo (${vercelErr ? vercelErr[1] : 'HTTP ' + r.status})` });
          if (r.status >= 400) return resolve({ ok: false, reason: `el servidor respondió HTTP ${r.status}` });
          if (!/Urbania Intelligence/.test(r.responseText || '')) return resolve({ ok: false, reason: 'la dirección responde, pero no es el tablero de Urbania Intelligence' });
          resolve({ ok: true });
        },
        onerror: () => resolve({ ok: false, reason: 'no se pudo conectar con la dirección' }),
        ontimeout: () => resolve({ ok: true, unknown: true }),
      });
    });
  }

  /** Navega la ventana al tablero y transfiere los datos por postMessage (con acuse de recibo). */
  async function sendToDashboard(win) {
    const payload = exportPayload();
    if (!payload.listings.length) { dashMessage('No hay avisos capturados.'); return ui.toast('Aún no hay avisos capturados.', 'warn'); }
    let target;
    try { target = new URL(cfg.dashboardUrl); } catch { ui.openSettings('La URL del tablero no es válida.'); return; }
    ui.progress('Verificando el tablero…', 0.98);
    dashProgress('Verificando el tablero…', 0.98);
    const chk = await checkDashboard(target.origin + '/');
    if (!chk.ok) {
      dashMessage(`No se pudo abrir el tablero: ${chk.reason}. Revisa la URL en los ajustes del capturador.`);
      ui.openSettings(`No se pudo abrir ${target.origin}: ${chk.reason}. Copia la URL exacta desde Vercel (Project → Domains).`);
      return;
    }
    win = win && !win.closed ? win : dashWin && !dashWin.closed ? dashWin : null;
    if (!win) { try { win = window.open('', 'urbania-dashboard'); } catch { /* bloqueada */ } }
    if (!win) { ui.highlightSend(); return ui.toast('Pulsa «Enviar al tablero» para abrir la ventana.', 'warn'); }
    target.hash = 'import';
    win.location.href = target.href;
    ui.progress(`Enviando ${fmt(payload.listings.length)} avisos al tablero…`, 1);
    await new Promise((resolve) => {
      let tries = 0;
      const onMsg = (ev) => {
        if (ev.origin !== target.origin || !ev.data || ev.data.kind !== 'URBANIA_ACK' || ev.data.batchId !== payload.batchId) return;
        cleanup(); ui.toast(`${fmt(ev.data.count)} avisos entregados y clasificados en el tablero.`, 'ok'); resolve();
      };
      const iv = setInterval(() => {
        if (++tries > 80 || win.closed) { cleanup(); ui.toast('El tablero no confirmó la recepción. Comprueba la URL en los ajustes o usa «Respaldo JSON» e impórtalo.', 'warn'); return resolve(); }
        try { win.postMessage(payload, target.origin); } catch { /* cargando */ }
      }, 500);
      function cleanup() { clearInterval(iv); window.removeEventListener('message', onMsg); }
      window.addEventListener('message', onMsg);
    });
  }
  function sendNow() {
    const win = openDashWindow();
    runExclusive(() => sendToDashboard(win));
  }

  function diagnostics() {
    const { cards, strategy } = findCards(document);
    const blobs = extractJsonBlobs(document);
    const report = {
      version: VERSION, url: location.href, at: nowISO(), strategy, cards: cards.length, total: readTotal(document),
      nextPage: nextPageUrl(document, location.href, 2),
      jsonBlobs: blobs.map((b) => ({ kind: b.kind, name: b.name, postings: collectPostingObjects(b.data).length })),
      parsed: scrapeDocument(document, location.href).listings.slice(0, 3),
      dataQa: Array.from(new Set($$(document, '[data-qa]').map((e) => e.getAttribute('data-qa')))).slice(0, 150),
      sampleCardsHtml: cards.slice(0, 2).map((c) => c.outerHTML.slice(0, 8000)),
    };
    download(`urbania-diagnostico-${stamp()}.json`, JSON.stringify(report, null, 2), 'application/json');
  }

  /* =========================================================================
   * 8. INDICADORES SOBRE CADA AVISO
   * ========================================================================= */
  const median = (arr) => { const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
  const areaOf = (l) => l.areaBuilt || l.areaTotal || null;
  const ppm2 = (l) => { const a = areaOf(l); return l.price && a ? l.price / a : null; };

  function injectBadges(force = false) {
    if (force) $$(document, '.ui-badge').forEach((b) => b.remove());
    if (!cfg.showBadges) return;
    const db = loadDB();
    const groups = {};
    for (const l of Object.values(db.listings)) {
      const v = ppm2(l); if (!v) continue;
      const k = `${l.district}|${l.operation}|${l.propertyType}|${l.currency}`;
      (groups[k] = groups[k] || []).push(v);
    }
    for (const card of findCards(document).cards) {
      if (card.querySelector('.ui-badge')) continue;
      const parsed = parseCard(card, { searchUrl: location.href });
      if (!parsed) continue;
      const l = db.listings[parsed.id] || parsed;
      const v = ppm2(l); if (!v) continue;
      const g = groups[`${l.district}|${l.operation}|${l.propertyType}|${l.currency}`] || [];
      const med = g.length >= 5 ? median(g) : null;
      const diff = med ? (v - med) / med : null;
      const hist = l.history && l.history.length > 1 ? l.history : null;
      const drop = hist ? (hist[hist.length - 1].price - hist[0].price) / hist[0].price : 0;
      const b = document.createElement('div');
      b.className = 'ui-badge';
      b.style.cssText = 'position:absolute;top:8px;left:8px;z-index:20;display:flex;align-items:center;gap:8px;padding:5px 9px;border-radius:6px;background:rgba(16,24,40,.9);color:#fff;font:500 12px/1.2 Inter,system-ui,sans-serif;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.2)';
      const color = diff == null ? '#c2c7d0' : diff <= -0.1 ? '#6ee787' : diff >= 0.1 ? '#ff9b9b' : '#c2c7d0';
      b.innerHTML = `<span>${l.currency === 'USD' ? 'US$' : 'S/'} ${Math.round(v).toLocaleString('es-PE')} /m²</span>` +
        (diff != null ? `<span style="color:${color};font-weight:600">${diff > 0 ? '+' : ''}${(diff * 100).toFixed(0)} % vs. distrito</span>` : '') +
        (drop < -0.005 ? `<span style="color:#6ee787;font-weight:600">Precio ${(drop * 100).toFixed(1)} %</span>` : '');
      if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
      card.appendChild(b);
    }
  }

  /* =========================================================================
   * 9. PANEL
   * ========================================================================= */
  const ICON = {
    logo: '<path d="M4 20V10l5-3v13M9 20V4l6 3v13M15 20v-8l5 2v6M2 20h20"/>',
    send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"/>',
    down: '<path d="M12 3v12M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    min: '<path d="M5 12h14"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  };
  const svg = (name, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
  const searchKey = (u) => { try { const x = new URL(u); return x.origin + x.pathname.replace(/-pagina-\d+/, '').replace(/\.html$/, ''); } catch { return u; } };

  const ui = (() => {
    const host = document.createElement('div');
    host.id = 'urbania-intelligence';
    host.style.cssText = 'position:fixed;z-index:2147483646;right:20px;bottom:20px;';
    document.documentElement.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
<style>
  :host{all:initial}
  *{box-sizing:border-box;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
  .fab{position:relative;display:flex;align-items:center;gap:8px;height:44px;padding:0 14px 0 12px;border-radius:10px;border:1px solid #2b3442;background:#101828;color:#fff;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 8px 24px rgba(16,24,40,.25)}
  .fab:hover{background:#1d2939}
  .fab .cnt{font-weight:500;color:#98a2b3;font-variant-numeric:tabular-nums}
  .panel{width:360px;max-height:84vh;overflow:auto;background:#fff;color:#101828;border:1px solid #e4e7ec;border-radius:12px;box-shadow:0 16px 48px rgba(16,24,40,.18);display:none}
  .open .panel{display:block}.open .fab{display:none}
  .fab.has-upd::after{content:"";position:absolute;top:-4px;right:-4px;width:10px;height:10px;border-radius:50%;background:#2e90fa;border:2px solid #fff}
  header{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid #eaecf0}
  .logo{width:30px;height:30px;border-radius:8px;background:#101828;color:#fff;display:grid;place-items:center}
  header b{display:block;font-size:14px}header small{display:block;font-size:12px;color:#667085}
  .icon-btn{margin-left:auto;width:30px;height:30px;border:0;border-radius:7px;background:none;color:#667085;cursor:pointer;display:grid;place-items:center}
  .icon-btn:hover{background:#f2f4f7;color:#101828}
  .body{padding:14px 16px 16px}
  .ctx{font-size:12.5px;color:#475467;margin-bottom:12px;line-height:1.45}
  .ctx b{color:#101828;font-weight:600}
  .stats{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid #eaecf0;border-radius:10px;margin-bottom:14px}
  .stat{padding:10px 12px;border-left:1px solid #eaecf0}.stat:first-child{border-left:0}
  .stat b{display:block;font-size:17px;font-weight:650;font-variant-numeric:tabular-nums}
  .stat span{font-size:11.5px;color:#667085}
  .primary{width:100%;height:42px;border:0;border-radius:9px;background:#101828;color:#fff;font-size:13.5px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;cursor:pointer}
  .primary:hover{background:#1d2939}
  .primary:disabled,.btn:disabled{opacity:.45;cursor:not-allowed}
  .row{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}
  .btn{height:36px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;color:#344054;font-size:12.5px;font-weight:500;display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer}
  .btn:hover{background:#f9fafb}
  .btn.pulse{border-color:#101828;box-shadow:0 0 0 3px rgba(16,24,40,.12)}
  .sec{display:flex;align-items:center;justify-content:space-between;margin:16px 0 8px;font-size:12px;font-weight:600;color:#344054}
  .sec span{font-weight:500;color:#667085}
  .prog{display:none;margin-top:14px;padding:12px;border:1px solid #eaecf0;border-radius:10px;background:#f9fafb}
  .prog.on{display:block}
  .prog p{margin:0 0 8px;font-size:12.5px;color:#344054;line-height:1.4}
  .bar{height:6px;border-radius:3px;background:#eaecf0;overflow:hidden}
  .bar i{display:block;height:100%;width:0;background:#101828;transition:width .3s}
  .prog .stop{margin-top:10px;height:30px;width:100%}
  .upd{display:none;align-items:center;gap:10px;margin-bottom:12px;padding:9px 10px 9px 12px;border-radius:8px;background:#eff8ff;border:1px solid #b2ddff;font-size:12.5px;color:#194185;line-height:1.35}
  .upd.on{display:flex}.upd span{flex:1}
  .upd button{height:28px;padding:0 10px;border-radius:6px;border:0;background:#175cd3;color:#fff;font-size:12px;font-weight:600;cursor:pointer}
  .links{display:flex;gap:14px;flex-wrap:wrap;margin-top:16px;padding-top:12px;border-top:1px solid #eaecf0}
  .links button{border:0;background:none;padding:0;font-size:12.5px;color:#475467;cursor:pointer}
  .links button:hover{color:#101828;text-decoration:underline}
  .links .danger{color:#b42318;margin-left:auto}
  .cfg{display:none;margin-top:14px;padding:12px;border:1px solid #eaecf0;border-radius:10px}
  .cfg.on{display:block}
  .cfg .err{display:none;margin-bottom:10px;padding:8px 10px;border-radius:8px;background:#fef3f2;color:#b42318;font-size:12px;line-height:1.4}
  .cfg .err.on{display:block}
  .cfg label{display:block;font-size:12px;color:#475467;font-weight:500;margin:8px 0 4px}
  .cfg input[type=text],.cfg input[type=number]{width:100%;height:34px;padding:0 10px;border:1px solid #d0d5dd;border-radius:8px;font-size:12.5px;color:#101828}
  .cfg .url{display:flex;gap:6px}.cfg .url input{flex:1}.cfg .url .btn{height:34px;padding:0 10px}
  .cfg .grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .cfg .chk{display:flex;gap:8px;align-items:flex-start;font-size:12.5px;color:#344054;font-weight:400;margin-top:10px;line-height:1.35}
  .cfg .hint{font-size:11.5px;color:#667085;margin-top:4px}
  .cfg .ok{color:#067647}.cfg .bad{color:#b42318}
  .toast{position:fixed;right:20px;top:20px;max-width:360px;background:#101828;color:#fff;padding:12px 14px;border-radius:10px;font-size:13px;line-height:1.45;box-shadow:0 12px 32px rgba(16,24,40,.3);border-left:3px solid #98a2b3;opacity:0;transform:translateY(-8px);transition:all .2s;pointer-events:none}
  .toast.on{opacity:1;transform:none}.toast.ok{border-left-color:#32d583}.toast.warn{border-left-color:#fdb022}
</style>
<div class="wrap">
  <button class="fab" title="Urbania Intelligence">${svg('logo', 18)}<span>Capturador</span><span class="cnt" data-k="fab">0</span></button>
  <div class="panel" role="dialog" aria-label="Capturador Urbania Intelligence">
    <header><div class="logo">${svg('logo', 18)}</div><div><b>Urbania Intelligence</b><small>Capturador de avisos · v${VERSION}</small></div><button class="icon-btn" data-a="min" title="Minimizar">${svg('min')}</button></header>
    <div class="body">
      <div class="upd" data-k="upd"><span data-k="updMsg"></span><button data-a="update">Actualizar</button></div>
      <div class="ctx" data-k="ctx"></div>
      <div class="stats">
        <div class="stat"><b data-k="total">0</b><span>Guardados</span></div>
        <div class="stat"><b data-k="search">0</b><span>Esta búsqueda</span></div>
        <div class="stat"><b data-k="detail">0</b><span>Con ficha</span></div>
      </div>
      <button class="primary" data-a="go">${svg('send')}<span data-k="goLabel">Capturar todo y enviar</span></button>
      <div class="row">
        <button class="btn" data-a="capture">${svg('down')}Solo capturar</button>
        <button class="btn" data-a="send">${svg('send')}Enviar al tablero</button>
      </div>
      <div class="sec">Cola de búsquedas <span data-k="queue">vacía</span></div>
      <div class="row" style="margin-top:0">
        <button class="btn" data-a="qadd">${svg('plus')}Añadir búsqueda</button>
        <button class="btn" data-a="qclear">Vaciar cola</button>
      </div>
      <div class="prog"><p class="msg"></p><div class="bar"><i></i></div><button class="btn stop" data-a="stop">${svg('stop', 14)}Detener</button></div>
      <div class="cfg">
        <div class="err"></div>
        <label>URL del tablero</label>
        <div class="url"><input type="text" data-c="dashboardUrl" placeholder="https://tu-proyecto.vercel.app"><button class="btn" data-a="test">Probar</button></div>
        <div class="hint" data-k="testResult">Vercel → tu proyecto → Domains.</div>
        <div class="grid2">
          <div><label>Pausa entre páginas (ms)</label><input type="number" data-c="delayMs" min="300" step="100"></div>
          <div><label>Máx. páginas (0 = todas)</label><input type="number" data-c="maxPages" min="0"></div>
        </div>
        <label class="chk"><input type="checkbox" data-c="autoEnrich"><span>Incluir ficha completa de cada aviso (coordenadas, antigüedad, amenities). Más lento.</span></label>
        <label class="chk"><input type="checkbox" data-c="showBadges"><span>Mostrar precio/m² y comparación con el distrito sobre cada aviso</span></label>
        <div class="row"><button class="btn" data-a="cfgClose">Cancelar</button><button class="primary" style="height:36px" data-a="save">Guardar</button></div>
      </div>
      <div class="links">
        <button data-a="cfg">Ajustes</button>
        <button data-a="backup">Respaldo JSON</button>
        <button data-a="diag">Diagnóstico</button>
        <button data-a="checkUpd">Buscar actualización</button>
        <button class="danger" data-a="clear">Borrar datos</button>
      </div>
    </div>
  </div>
  <div class="toast" role="status"></div>
</div>`;
    const wrap = root.querySelector('.wrap');
    const q = (s) => root.querySelector(s);
    const set = (k, v) => { const el = root.querySelector(`[data-k="${k}"]`); if (el) el.textContent = v; };

    function fillCfg() {
      for (const inp of root.querySelectorAll('[data-c]')) {
        const k = inp.getAttribute('data-c');
        if (inp.type === 'checkbox') inp.checked = !!cfg[k]; else inp.value = cfg[k];
      }
    }
    function readCfg() {
      for (const inp of root.querySelectorAll('[data-c]')) {
        const k = inp.getAttribute('data-c');
        cfg[k] = inp.type === 'checkbox' ? inp.checked : inp.type === 'number' ? Math.max(0, +inp.value || 0) : inp.value.trim().replace(/\/+$/, '');
      }
      cfg.delayMs = Math.max(300, cfg.delayMs || 1200);
    }
    function openSettings(error) {
      wrap.classList.add('open');
      fillCfg();
      q('.cfg').classList.add('on');
      const e = q('.cfg .err');
      e.textContent = error || ''; e.classList.toggle('on', !!error);
    }

    const actions = {
      update: () => installUpdate(),
      checkUpd: () => checkUpdate(true).then((v) => { if (!v) toast('No se pudo consultar GitHub. Revisa tu conexión.', 'warn'); else if (cmpVer(v, VERSION) <= 0) toast(`Tienes la última versión (v${VERSION}).`); }),
      go: () => captureAndSend(),
      capture: () => captureOnly(),
      send: () => { q('[data-a="send"]').classList.remove('pulse'); sendNow(); },
      qadd: () => queueAdd(),
      qclear: () => { if (confirm('¿Vaciar la cola de búsquedas?')) queueClear(); },
      stop: () => { abortFlag = true; if (GM_getValue(CRAWL_KEY, null)) stopCrawl('Recorrido detenido.'); else toast('Deteniendo… El progreso queda guardado para reanudar.', 'ok'); },
      min: () => wrap.classList.remove('open'),
      cfg: () => (q('.cfg').classList.contains('on') ? q('.cfg').classList.remove('on') : openSettings()),
      cfgClose: () => q('.cfg').classList.remove('on'),
      save: () => {
        readCfg();
        try { new URL(cfg.dashboardUrl); } catch { return openSettings('La URL del tablero no es válida.'); }
        saveCfg(); q('.cfg').classList.remove('on'); toast('Ajustes guardados.', 'ok'); injectBadges(true);
      },
      test: async () => {
        readCfg();
        const el = q('[data-k="testResult"]');
        let u; try { u = new URL(cfg.dashboardUrl); } catch { el.className = 'hint bad'; el.textContent = 'URL no válida.'; return; }
        el.className = 'hint'; el.textContent = 'Comprobando…';
        const r = await checkDashboard(u.origin + '/');
        el.className = 'hint ' + (r.ok ? 'ok' : 'bad');
        el.textContent = r.ok ? (r.unknown ? 'No se pudo verificar, pero la URL parece accesible.' : 'Conexión correcta con el tablero.') : `Error: ${r.reason}.`;
      },
      backup: () => download(`urbania-respaldo-${stamp()}.json`, JSON.stringify(exportPayload()), 'application/json'),
      diag: () => { diagnostics(); toast('Diagnóstico descargado.', 'ok'); },
      clear: () => { if (confirm('¿Eliminar todos los avisos guardados en el capturador? El tablero conserva sus propios datos.')) { saveDB({ listings: {}, runs: [] }); GM_deleteValue(RESUME_KEY); injectBadges(true); refresh(); toast('Datos eliminados.', 'ok'); } },
    };
    q('.fab').onclick = () => { wrap.classList.add('open'); refresh(); };
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      e.preventDefault();
      const fn = actions[b.getAttribute('data-a')];
      if (fn) Promise.resolve(fn()).catch((err) => { console.error(err); toast('Error: ' + err.message, 'warn'); progress(null); });
    });

    let tt;
    function toast(msg, kind) {
      const t = q('.toast'); t.textContent = msg; t.className = `toast on ${kind || ''}`;
      clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), kind === 'warn' ? 9000 : 5000);
    }
    function progress(msg, frac) {
      const p = q('.prog');
      if (msg == null) { p.classList.remove('on'); return; }
      wrap.classList.add('open');
      p.classList.add('on'); q('.prog .msg').textContent = msg; q('.bar i').style.width = Math.min(100, Math.round((frac || 0) * 100)) + '%';
      dashProgress(msg, frac);
    }
    function setBusy(on) {
      for (const a of ['go', 'capture', 'send', 'qadd', 'qclear', 'clear']) { const b = q(`[data-a="${a}"]`); if (b) b.disabled = on; }
    }
    function highlightSend() { wrap.classList.add('open'); q('[data-a="send"]').classList.add('pulse'); }
    function refresh() {
      const all = allListings();
      const key = searchKey(location.href);
      const total = readTotal(document);
      const inSearch = all.filter((l) => l.searchUrl && searchKey(l.searchUrl) === key).length;
      const queue = GM_getValue(QUEUE_KEY, []);
      const qp = queue.filter((x) => !x.done).length;
      set('total', fmt(all.length));
      set('search', fmt(inSearch));
      set('detail', fmt(all.filter((l) => l.detailScrapedAt && !l.detailError).length));
      set('fab', fmt(all.length));
      set('queue', queue.length ? `${qp} pendiente${qp === 1 ? '' : 's'} de ${queue.length}` : 'vacía');
      set('goLabel', qp ? `Capturar cola (${qp}) y enviar` : 'Capturar todo y enviar');
      const cards = findCards(document).cards.length;
      q('[data-k="ctx"]').innerHTML = cards
        ? `Búsqueda actual: <b>${total ? fmt(total) + ' resultados' : cards + ' avisos en esta página'}</b>. Se recorrerán todas las páginas${cfg.autoEnrich ? ' y sus fichas' : ''}.`
        : 'Abre una página de resultados de búsqueda de urbania.pe para capturar.';
    }
    function showUpdate(latest) {
      const box = q('[data-k="upd"]'); if (!box) return;
      box.classList.toggle('on', !!latest);
      if (latest) set('updMsg', `Nueva versión v${latest} publicada en GitHub (tienes v${VERSION}).`);
      q('.fab').classList.toggle('has-upd', !!latest);
    }
    return { toast, progress, refresh, setBusy, highlightSend, openSettings, showUpdate };
  })();

  /* =========================================================================
   * 9b. ACTUALIZACIÓN AUTOMÁTICA DESDE GITHUB
   * Tampermonkey instala solo las versiones nuevas (@updateURL) según su intervalo
   * de revisión. Además, el capturador consulta GitHub al cargar y avisa en el
   * panel apenas hay una versión publicada, con un botón para instalarla ya.
   * ========================================================================= */
  function cmpVer(a, b) {
    const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
    return 0;
  }
  function checkUpdate(force) {
    const st = GM_getValue(UPDATE_KEY, {});
    if (!force && st.checkedAt && Date.now() - st.checkedAt < UPDATE_EVERY_MS) {
      ui.showUpdate(st.latest && cmpVer(st.latest, VERSION) > 0 ? st.latest : null);
      return Promise.resolve(st.latest || null);
    }
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: 'GET', url: `${UPDATE_URL}?t=${Date.now()}`, timeout: 15000,
        headers: { 'Cache-Control': 'no-cache' },
        onload: (r) => {
          const m = r.status === 200 && /^\/\/\s*@version\s+([\d.]+)/m.exec(r.responseText || '');
          if (!m) return resolve(null);
          GM_setValue(UPDATE_KEY, { checkedAt: Date.now(), latest: m[1] });
          ui.showUpdate(cmpVer(m[1], VERSION) > 0 ? m[1] : null);
          resolve(m[1]);
        },
        onerror: () => resolve(null), ontimeout: () => resolve(null),
      });
    });
  }
  function installUpdate() {
    // Tampermonkey intercepta la URL .user.js y muestra su pantalla de actualización (un clic).
    window.open(UPDATE_URL, '_blank');
    GM_deleteValue(UPDATE_KEY);
    ui.toast('Confirma la actualización en la pestaña de Tampermonkey y luego recarga esta página.');
  }

  /* =========================================================================
   * 10. ARRANQUE
   * ========================================================================= */
  GM_registerMenuCommand('Abrir capturador', () => ui.refresh() || document.getElementById('urbania-intelligence').shadowRoot.querySelector('.fab').click());
  GM_registerMenuCommand('Configurar URL del tablero', () => ui.openSettings());
  GM_registerMenuCommand('Buscar actualización', () => checkUpdate(true).then((v) => v && cmpVer(v, VERSION) > 0 ? installUpdate() : ui.toast(v ? `Tienes la última versión (v${VERSION}).` : 'No se pudo consultar GitHub.', v ? '' : 'warn')));
  checkUpdate(false);

  ui.refresh();
  if (GM_getValue(CRAWL_KEY, null)) crawlStep();
  else waitForCards(6000).then(() => { injectBadges(); ui.refresh(); });

  let mo;
  new MutationObserver((muts) => {
    if (muts.every((m) => [...m.addedNodes].every((n) => n.nodeType === 1 && n.classList && n.classList.contains('ui-badge')))) return;
    clearTimeout(mo); mo = setTimeout(() => { injectBadges(); ui.refresh(); }, 800);
  }).observe(document.body, { childList: true, subtree: true });
})();
