// ==UserScript==
// @name         Urbania Intelligence · Scraper para agentes inmobiliarios
// @namespace    https://github.com/cintiacpbv-dev/urbania
// @version      1.1.0
// @description  Captura inmuebles, precios, áreas, ubicación y métricas de urbania.pe y los envía a tu dashboard (Vercel / Supabase).
// @author       Urbania Intelligence
// @match        https://urbania.pe/*
// @match        https://www.urbania.pe/*
// @icon         https://urbania.pe/favicon.ico
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* =========================================================================
   * 0. CONFIGURACIÓN
   * ========================================================================= */
  const VERSION = '1.1.0';
  const DB_KEY = 'ui_db_v1';
  const CFG_KEY = 'ui_cfg_v1';
  const CRAWL_KEY = 'ui_crawl_v1';

  const DEFAULT_CFG = {
    dashboardUrl: 'https://urbania-dashboard.vercel.app', // cámbialo tras desplegar en Vercel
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
    const pType = inferType(txt(titleEl), url, ctx.searchUrl, descr.slice(0, 120));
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
        ui.toast(`⏳ ${e.message}: reintento ${i}/${tries - 1} en ${Math.round(wait / 1000)} s`, 'warn');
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
  const fmtDur = (ms) => { const m = Math.round(ms / 60000); return m < 1 ? '<1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

  /**
   * Recorre TODAS las páginas de una búsqueda (sin tope si maxPages = 0).
   * Guarda el progreso tras cada página para poder reanudar si se corta.
   */
  async function captureSearch(startUrl, opts = {}) {
    abortFlag = false;
    const t0 = Date.now();
    let url, page, doc, added = 0, emptyStreak = 0;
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
      const eta = Number.isFinite(goal) ? ` · faltan ~${fmtDur(avg * (goal - page))}` : '';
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
        if (!e.fatal) ui.toast(`⚠️ Se detuvo en la página ${page + 1} (${e.message}). Pulsa «Todas las páginas» para reanudar.`, 'warn');
        else GM_deleteValue(RESUME_KEY);
        break;
      }
      const { listings } = scrapeDocument(res.doc, nxt);
      if (!listings.length) {
        if (page === 1) ui.toast('Las páginas descargadas no traen avisos (render dinámico). Usa el «Modo navegación».', 'warn');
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
    return { pages: page, found: seen.size, added, total, aborted: abortFlag };
  }

  async function runExclusive(fn) {
    if (busy) return ui.toast('Ya hay una captura en curso. Pulsa «Detener» si quieres cancelarla.', 'warn');
    busy = true;
    try { return await fn(); } finally { busy = false; ui.progress(null); injectBadges(true); ui.refresh(); }
  }

  function scrapeAllPagesFetch() {
    return runExclusive(async () => {
      const resume = GM_getValue(RESUME_KEY, null);
      let r;
      if (resume && resume.startUrl === location.href && confirm(`Hay una captura sin terminar de esta búsqueda (página ${resume.page}). ¿Reanudar desde ahí?\n\nCancelar = empezar de cero.`)) {
        r = await captureSearch(location.href, { resume });
      } else {
        GM_deleteValue(RESUME_KEY);
        r = await captureSearch(location.href);
      }
      ui.toast(`✅ ${r.found.toLocaleString('es-PE')} avisos en ${r.pages} páginas · ${r.added} nuevos${r.total && r.found < r.total * 0.9 ? ` · el sitio anuncia ${r.total.toLocaleString('es-PE')}: usa la cola dividiendo por distrito o rango de precio` : ''}`, 'ok');
      if (cfg.autoEnrich && !r.aborted) await enrichLoop();
    });
  }

  /* Cola de búsquedas: para cubrir el 100 % cuando el sitio limita la paginación. */
  function queueAdd() {
    const q = GM_getValue(QUEUE_KEY, []);
    if (q.some((x) => x.url === location.href)) return ui.toast('Esta búsqueda ya está en la cola', 'warn');
    q.push({ url: location.href, title: clean(document.title).slice(0, 80), total: readTotal(document), done: false });
    GM_setValue(QUEUE_KEY, q);
    ui.toast(`➕ Añadida a la cola (${q.length} búsquedas). Ve a otra búsqueda y añádela, o pulsa «Procesar cola».`, 'ok');
    ui.refresh();
  }
  function queueRun() {
    return runExclusive(async () => {
      const q = GM_getValue(QUEUE_KEY, []);
      const pending = q.filter((x) => !x.done);
      if (!pending.length) return ui.toast('La cola está vacía o ya fue procesada. Añade búsquedas con «➕ Añadir a cola».', 'warn');
      let found = 0, added = 0, i = 0;
      for (const item of pending) {
        if (abortFlag) break;
        i++;
        try {
          const r = await captureSearch(item.url, { label: `Búsqueda ${i}/${pending.length}`, startKey: item.url });
          found += r.found; added += r.added;
          if (!r.aborted) { item.done = true; item.found = r.found; item.at = nowISO(); GM_setValue(QUEUE_KEY, q); }
        } catch (e) { ui.toast(`⚠️ Búsqueda ${i}: ${e.message}`, 'warn'); }
        await sleep(jitter(cfg.delayMs));
      }
      ui.toast(`✅ Cola procesada: ${found.toLocaleString('es-PE')} avisos · ${added} nuevos`, 'ok');
      if (cfg.autoEnrich && !abortFlag) await enrichLoop();
    });
  }
  function queueClear() { GM_setValue(QUEUE_KEY, []); ui.refresh(); ui.toast('Cola vaciada', 'ok'); }

  /* Modo navegación: recorre las páginas cargándolas en la pestaña (más robusto). */
  function startCrawl() {
    GM_setValue(CRAWL_KEY, { active: true, page: 1, maxPages: cfg.maxPages > 0 ? cfg.maxPages : 0, startUrl: location.href, found: 0, added: 0 });
    crawlStep();
  }
  function stopCrawl(msg) {
    const st = GM_getValue(CRAWL_KEY, null);
    GM_deleteValue(CRAWL_KEY);
    if (st) logRun({ type: 'crawl', pages: st.page, found: st.found, added: st.added, url: st.startUrl });
    ui.progress(null);
    if (msg) ui.toast(msg, 'ok');
    ui.refresh();
  }
  async function crawlStep() {
    const st = GM_getValue(CRAWL_KEY, null);
    if (!st || !st.active) return;
    await waitForCards(8000);
    await autoScroll();
    const { listings } = scrapeDocument(document, location.href);
    const r = upsert(listings);
    st.found += listings.length; st.added += r.added;
    const lim = st.maxPages > 0 ? st.maxPages : Infinity;
    ui.progress(`Modo navegación · página ${st.page} · ${st.found} avisos`, Number.isFinite(lim) ? st.page / lim : 0.5);
    if (!listings.length || st.page >= lim) { GM_setValue(CRAWL_KEY, st); return stopCrawl(`✅ Recorrido terminado: ${st.found} avisos, ${st.added} nuevos`); }
    const nxt = nextPageUrl(document, location.href, st.page + 1);
    if (!nxt || nxt === location.href) { GM_setValue(CRAWL_KEY, st); return stopCrawl(`✅ Última página alcanzada: ${st.found} avisos`); }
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

  /** Abre la ficha de cada aviso pendiente (todas si detailLimit = 0). Guarda por lotes y se puede reanudar. */
  async function enrichLoop() {
    abortFlag = false;
    const db = loadDB();
    let todo = Object.values(db.listings).filter((l) => l.url && (!l.detailScrapedAt || (l.detailError && (l.detailTries || 0) < 3)));
    if (cfg.detailLimit > 0) todo = todo.slice(0, cfg.detailLimit);
    if (!todo.length) return ui.toast('Todas las fichas ya están enriquecidas 🎉', 'ok');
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
      const eta = fmtDur(((Date.now() - t0) / i) * (todo.length - i));
      ui.progress(`Ficha ${i.toLocaleString('es-PE')}/${todo.length.toLocaleString('es-PE')} · ${geo} con coordenadas · faltan ~${eta}`, i / todo.length);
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
    ui.toast(`📍 ${i.toLocaleString('es-PE')} fichas enriquecidas · ${geo} con coordenadas${errors ? ` · ${errors} con error (se reintentarán)` : ''}`, 'ok');
  }
  const enrichDetails = () => runExclusive(enrichLoop);

  /* =========================================================================
   * 7. EXPORTACIÓN Y ENVÍO AL DASHBOARD
   * ========================================================================= */
  function allListings() { return Object.values(loadDB().listings); }

  function download(name, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const CSV_COLS = ['id', 'operation', 'propertyType', 'title', 'price', 'currency', 'maintenance', 'maintenanceCurrency', 'areaTotal', 'areaBuilt', 'bedrooms', 'bathrooms', 'parking', 'ageYears', 'district', 'city', 'address', 'lat', 'lng', 'publisher', 'postedDays', 'isDevelopment', 'url', 'firstSeen', 'lastSeen'];
  function toCSV(rows) {
    const esc = (v) => { if (v == null) return ''; const s = String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return '﻿' + [CSV_COLS.join(',')].concat(rows.map((r) => CSV_COLS.map((c) => esc(r[c])).join(','))).join('\n');
  }
  function exportPayload() {
    const db = loadDB();
    return { kind: 'URBANIA_EXPORT', version: VERSION, exportedAt: nowISO(), batchId: Math.random().toString(36).slice(2), listings: Object.values(db.listings), runs: db.runs || [] };
  }

  /** Abre el dashboard y le transfiere los datos vía postMessage (con reintentos y acuse). */
  function sendToDashboard() {
    const payload = exportPayload();
    if (!payload.listings.length) return ui.toast('Aún no hay datos: captura una búsqueda primero.', 'warn');
    const target = new URL(cfg.dashboardUrl);
    target.hash = 'import';
    const win = window.open(target.href, 'urbania-dashboard');
    if (!win) { ui.toast('El navegador bloqueó la ventana emergente. Permítela para este sitio.', 'warn'); return; }
    ui.launch();
    let acked = false, tries = 0;
    const onMsg = (ev) => {
      if (ev.origin !== target.origin) return;
      if (ev.data && ev.data.kind === 'URBANIA_ACK' && ev.data.batchId === payload.batchId) {
        acked = true; window.removeEventListener('message', onMsg);
        ui.toast(`🛰️ ${ev.data.count ?? payload.listings.length} inmuebles aterrizaron en el dashboard`, 'ok');
      }
    };
    window.addEventListener('message', onMsg);
    const iv = setInterval(() => {
      tries++;
      if (acked || tries > 60 || win.closed) {
        clearInterval(iv); window.removeEventListener('message', onMsg);
        if (!acked) ui.toast('No hubo confirmación del dashboard. Revisa la URL en ⚙️ o usa «JSON» y arrástralo al dashboard.', 'warn');
        return;
      }
      try { win.postMessage(payload, target.origin); } catch { /* aún cargando */ }
    }, 500);
  }

  function diagnostics() {
    const { cards, strategy } = findCards(document);
    const blobs = extractJsonBlobs(document);
    const sample = cards.slice(0, 2).map((c) => c.outerHTML.slice(0, 6000));
    const report = {
      version: VERSION, url: location.href, at: nowISO(), strategy, cards: cards.length,
      jsonBlobs: blobs.map((b) => ({ kind: b.kind, name: b.name, postings: collectPostingObjects(b.data).length })),
      parsed: scrapeDocument(document, location.href).listings.slice(0, 3),
      dataQa: Array.from(new Set($$(document, '[data-qa]').map((e) => e.getAttribute('data-qa')))).slice(0, 120),
      sampleCardsHtml: sample,
    };
    download(`urbania-diagnostico-${stamp()}.json`, JSON.stringify(report, null, 2), 'application/json');
    ui.toast('🧪 Diagnóstico descargado. Compártelo para afinar los selectores.', 'ok');
  }

  /* =========================================================================
   * 8. BADGES DE INTELIGENCIA EN LA PÁGINA
   * ========================================================================= */
  const median = (arr) => { const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
  function areaOf(l) { return l.areaBuilt || l.areaTotal || null; }
  function ppm2(l) { const a = areaOf(l); return l.price && a ? l.price / a : null; }

  function injectBadges(force = false) {
    if (!cfg.showBadges) return;
    if (force) $$(document, '.ui-badge').forEach((b) => b.remove());
    const db = loadDB();
    const all = Object.values(db.listings);
    const groups = {};
    for (const l of all) {
      const v = ppm2(l); if (!v) continue;
      const k = `${l.district}|${l.operation}|${l.propertyType}|${l.currency}`;
      (groups[k] = groups[k] || []).push(v);
    }
    const { cards } = findCards(document);
    for (const card of cards) {
      if (card.querySelector('.ui-badge')) continue;
      const l = parseCard(card, { searchUrl: location.href });
      if (!l) continue;
      const stored = db.listings[l.id] || l;
      const v = ppm2(stored);
      if (!v) continue;
      const g = groups[`${stored.district}|${stored.operation}|${stored.propertyType}|${stored.currency}`] || [];
      const med = g.length >= 5 ? median(g) : null;
      const diff = med ? (v - med) / med : null;
      const sym = stored.currency === 'USD' ? 'US$' : 'S/';
      const b = document.createElement('div');
      b.className = 'ui-badge';
      const tone = diff == null ? '#5b6b8c' : diff <= -0.12 ? '#0aac23' : diff >= 0.12 ? '#dc3c3d' : '#5b6b8c';
      const hist = stored.history && stored.history.length > 1 ? stored.history : null;
      const drop = hist ? (hist[hist.length - 1].price - hist[0].price) / hist[0].price : 0;
      b.innerHTML = `<span>${sym} ${Math.round(v).toLocaleString('es-PE')}/m²</span>` +
        (diff != null ? `<b>${diff <= -0.12 ? '▼ Oportunidad ' : diff >= 0.12 ? '▲ ' : '≈ '}${(diff * 100).toFixed(0)}% vs mediana distrito</b>` : '<b>Mediana: faltan datos</b>') +
        (drop < -0.005 ? `<b>💸 Bajó ${(Math.abs(drop) * 100).toFixed(1)}%</b>` : '');
      b.style.cssText = `position:absolute;top:8px;left:8px;z-index:20;display:flex;gap:6px;flex-wrap:wrap;font:600 12px/1.2 system-ui,sans-serif;color:#fff;pointer-events:none`;
      for (const s of b.children) s.style.cssText = `background:${s.tagName === 'SPAN' ? 'rgba(15,23,42,.88)' : tone};padding:4px 8px;border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,.25);font-weight:${s.tagName === 'B' ? 700 : 600}`;
      if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
      card.appendChild(b);
    }
  }

  /* =========================================================================
   * 9. INTERFAZ (panel flotante en Shadow DOM)
   * ========================================================================= */
  const ui = (() => {
    const host = document.createElement('div');
    host.id = 'urbania-intelligence';
    host.style.cssText = 'position:fixed;z-index:2147483646;right:18px;bottom:18px;';
    document.documentElement.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
<style>
  :host{all:initial}
  *{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
  .fab{width:62px;height:62px;border-radius:20px;border:0;cursor:pointer;background:conic-gradient(from 210deg,#6a4ce2,#257de0,#00b894,#6a4ce2);box-shadow:0 10px 30px rgba(37,125,224,.45);display:grid;place-items:center;color:#fff;font-size:28px;transition:transform .2s}
  .fab:hover{transform:translateY(-3px) rotate(-4deg)}
  .fab .cnt{position:absolute;top:-6px;right:-6px;background:#ec4647;color:#fff;font:700 11px system-ui;border-radius:999px;padding:3px 7px;border:2px solid #fff}
  .panel{width:360px;max-height:82vh;overflow:auto;background:rgba(12,16,28,.96);color:#e8ecf5;border:1px solid rgba(255,255,255,.1);border-radius:22px;box-shadow:0 24px 60px rgba(0,0,0,.45);backdrop-filter:blur(12px);padding:16px;display:none}
  .open .panel{display:block}.open .fab{display:none}
  header{display:flex;align-items:center;gap:10px;margin-bottom:12px}
  header .logo{width:36px;height:36px;border-radius:12px;background:conic-gradient(from 210deg,#6a4ce2,#257de0,#00b894,#6a4ce2);display:grid;place-items:center;font-size:18px}
  header h1{font-size:15px;margin:0;line-height:1.1}header small{color:#8d98b3;font-size:11px}
  header .x{margin-left:auto;background:none;border:0;color:#8d98b3;font-size:20px;cursor:pointer}
  .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px}
  .stat{background:rgba(255,255,255,.05);border-radius:14px;padding:10px}
  .stat b{display:block;font-size:17px}.stat span{font-size:10.5px;color:#8d98b3;text-transform:uppercase;letter-spacing:.04em}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  button.act{border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.06);color:#e8ecf5;border-radius:12px;padding:10px;font-size:12.5px;font-weight:600;cursor:pointer;text-align:left;display:flex;gap:8px;align-items:center;transition:background .15s,transform .15s}
  button.act:hover{background:rgba(255,255,255,.12);transform:translateY(-1px)}
  button.act.full{grid-column:1/-1}
  .launch{grid-column:1/-1;position:relative;overflow:hidden;border:0;border-radius:16px;padding:14px 16px;cursor:pointer;color:#fff;font-weight:800;font-size:14px;letter-spacing:.02em;background:linear-gradient(120deg,#6a4ce2,#257de0 45%,#00b894);background-size:200% 200%;animation:flow 6s ease infinite;box-shadow:0 10px 26px rgba(106,76,226,.4);display:flex;align-items:center;gap:10px;justify-content:center}
  .launch .rocket{display:inline-block;font-size:20px;transition:transform .2s}
  .launch:hover .rocket{transform:translate(3px,-3px) rotate(-8deg)}
  .launch.fly .rocket{animation:fly 1.1s cubic-bezier(.5,-0.4,.7,1) forwards}
  .launch .trail{position:absolute;inset:0;pointer-events:none}
  .launch .star{position:absolute;width:3px;height:3px;border-radius:50%;background:#fff;opacity:.0;animation:twinkle 2.4s infinite}
  @keyframes flow{0%{background-position:0% 50%}50%{background-position:100% 50%}100%{background-position:0% 50%}}
  @keyframes fly{0%{transform:translate(0,0)}30%{transform:translate(-6px,6px) rotate(10deg)}100%{transform:translate(260px,-120px) rotate(-30deg) scale(.4);opacity:0}}
  @keyframes twinkle{0%,100%{opacity:0}50%{opacity:.9}}
  .sec{font-size:10.5px;color:#8d98b3;text-transform:uppercase;letter-spacing:.08em;margin:14px 0 6px}
  .prog{margin:12px 0 0;display:none}.prog.on{display:block}
  .bar{height:8px;border-radius:99px;background:rgba(255,255,255,.08);overflow:hidden}
  .bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#257de0,#00b894);transition:width .3s}
  .prog p{font-size:12px;margin:6px 0;color:#b9c3da;display:flex;justify-content:space-between;align-items:center;gap:8px}
  .prog button{background:#ec4647;border:0;color:#fff;border-radius:8px;padding:4px 10px;font-weight:700;cursor:pointer}
  .toast{position:fixed;right:18px;top:18px;max-width:340px;background:#111827;color:#fff;padding:12px 14px;border-radius:14px;font-size:13px;box-shadow:0 10px 30px rgba(0,0,0,.35);border-left:4px solid #257de0;opacity:0;transform:translateY(-10px);transition:all .25s;pointer-events:none}
  .toast.on{opacity:1;transform:none}.toast.ok{border-color:#0aac23}.toast.warn{border-color:#fbb315}
  .cfg{display:none;margin-top:10px;background:rgba(255,255,255,.04);border-radius:14px;padding:10px}
  .cfg.on{display:block}
  .cfg label{display:block;font-size:11.5px;color:#8d98b3;margin:6px 0 3px}
  .cfg input[type=text],.cfg input[type=number]{width:100%;padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:#0b1020;color:#fff;font-size:12.5px}
  .cfg .row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
  .cfg .chk{display:flex;gap:6px;align-items:center;color:#b9c3da;font-size:12px;margin-top:8px}
  .cfg .save{margin-top:10px;width:100%;background:#257de0;border:0;color:#fff;border-radius:10px;padding:9px;font-weight:700;cursor:pointer}
  .note{font-size:11px;color:#8d98b3;margin:6px 0 0}
  .qcount{background:#257de0;color:#fff;border-radius:99px;padding:1px 7px;margin-left:4px;letter-spacing:0}
  .qcount:empty{display:none}
  .foot{margin-top:12px;font-size:10.5px;color:#64708c;text-align:center}
  .foot a{color:#84b9f3}
</style>
<div class="wrap">
  <button class="fab" title="Urbania Intelligence">🏙️<span class="cnt">0</span></button>
  <div class="panel">
    <header><div class="logo">🏙️</div><div><h1>Urbania Intelligence</h1><small>Radar de mercado para agentes · v${VERSION}</small></div><button class="x" title="Minimizar">–</button></header>
    <div class="stats">
      <div class="stat"><b data-k="page">0</b><span>En página</span></div>
      <div class="stat"><b data-k="total">0</b><span>Guardados</span></div>
      <div class="stat"><b data-k="dist">0</b><span>Distritos</span></div>
      <div class="stat"><b data-k="ppm">–</b><span>S/ por m²</span></div>
      <div class="stat"><b data-k="ppmu">–</b><span>US$ por m²</span></div>
      <div class="stat"><b data-k="geo">0</b><span>Con mapa</span></div>
    </div>
    <div class="grid">
      <button class="launch" data-a="send"><span class="trail"></span><span class="rocket">🚀</span> Lanzar al Dashboard</button>
    </div>
    <div class="sec">Capturar</div>
    <div class="grid">
      <button class="act" data-a="page">🔍 Esta página</button>
      <button class="act" data-a="all">⚡ Todas las páginas</button>
      <button class="act" data-a="crawl">🧭 Modo navegación</button>
      <button class="act" data-a="detail">📍 Enriquecer fichas</button>
    </div>
    <div class="sec">Cola de búsquedas <span class="qcount" data-k="queue"></span></div>
    <div class="grid">
      <button class="act" data-a="qadd">➕ Añadir a cola</button>
      <button class="act" data-a="qrun">▶️ Procesar cola</button>
      <button class="act full" data-a="qclear">🧹 Vaciar cola</button>
    </div>
    <div class="sec">Exportar y herramientas</div>
    <div class="grid">
      <button class="act" data-a="csv">📄 CSV (Excel)</button>
      <button class="act" data-a="json">🧬 JSON</button>
      <button class="act" data-a="copy">📋 Copiar JSON</button>
      <button class="act" data-a="diag">🧪 Diagnóstico</button>
      <button class="act" data-a="cfg">⚙️ Ajustes</button>
      <button class="act" data-a="clear">🗑️ Borrar datos</button>
    </div>
    <div class="cfg">
      <label>URL de tu dashboard (Vercel)</label>
      <input type="text" data-c="dashboardUrl" placeholder="https://tu-proyecto.vercel.app">
      <div class="row">
        <div><label>Máx. páginas</label><input type="number" data-c="maxPages" min="0"></div>
        <div><label>Pausa (ms)</label><input type="number" data-c="delayMs" min="300" step="100"></div>
        <div><label>Fichas/tanda</label><input type="number" data-c="detailLimit" min="0"></div>
      </div>
      <p class="note">0 = sin límite (recomendado). Con «Máx. páginas» en 0 se recorren todas las páginas de la búsqueda.</p>
      <label class="chk"><input type="checkbox" data-c="autoEnrich"> Abrir todas las fichas al terminar cada captura (coordenadas, antigüedad, amenities)</label>
      <label class="chk"><input type="checkbox" data-c="showBadges"> Mostrar badges de precio/m² en los avisos</label>
      <button class="save">Guardar ajustes</button>
    </div>
    <div class="prog"><p><span class="msg"></span><button class="stop">Detener</button></p><div class="bar"><i></i></div></div>
    <div class="foot">Datos guardados localmente en Tampermonkey · <a href="#" data-a="open">Abrir dashboard ↗</a></div>
  </div>
  <div class="toast"></div>
</div>`;
    const wrap = root.querySelector('.wrap');
    const q = (s) => root.querySelector(s);

    // Estrellas decorativas en el botón de lanzamiento
    const trail = q('.trail');
    for (let i = 0; i < 14; i++) {
      const s = document.createElement('span'); s.className = 'star';
      s.style.left = Math.random() * 100 + '%'; s.style.top = Math.random() * 100 + '%'; s.style.animationDelay = (Math.random() * 2.4) + 's';
      trail.appendChild(s);
    }

    q('.fab').onclick = () => { wrap.classList.add('open'); refresh(); };
    q('.x').onclick = () => wrap.classList.remove('open');
    q('.stop').onclick = () => { abortFlag = true; toast('⏹️ Deteniendo… el progreso queda guardado para reanudar', 'ok'); if (GM_getValue(CRAWL_KEY, null)) stopCrawl('⏹️ Recorrido detenido'); };

    for (const inp of root.querySelectorAll('[data-c]')) {
      const k = inp.getAttribute('data-c');
      if (inp.type === 'checkbox') inp.checked = !!cfg[k]; else inp.value = cfg[k];
    }
    q('.save').onclick = () => {
      for (const inp of root.querySelectorAll('[data-c]')) {
        const k = inp.getAttribute('data-c');
        cfg[k] = inp.type === 'checkbox' ? inp.checked : inp.type === 'number' ? Math.max(0, +inp.value || 0) : inp.value.trim().replace(/\/+$/, '');
      }
      cfg.delayMs = Math.max(300, cfg.delayMs || 1200);
      try { new URL(cfg.dashboardUrl); } catch { return toast('La URL del dashboard no es válida', 'warn'); }
      saveCfg(); toast('Ajustes guardados', 'ok'); q('.cfg').classList.remove('on');
    };

    const actions = {
      page: async () => {
        await autoScroll();
        const { listings, meta } = scrapeDocument(document, location.href);
        if (!listings.length) return toast('No se detectaron avisos en esta página. Prueba en una página de resultados o usa 🧪 Diagnóstico.', 'warn');
        const r = upsert(listings);
        logRun({ type: 'page', found: listings.length, added: r.added, url: location.href, strategy: meta.strategy });
        toast(`✅ ${listings.length} avisos · ${r.added} nuevos · ${r.priceChanges} cambios de precio`, 'ok');
        injectBadges(true); refresh();
      },
      all: () => scrapeAllPagesFetch(),
      crawl: () => { if (confirm(`Se recorrerán ${cfg.maxPages > 0 ? 'hasta ' + cfg.maxPages : 'TODAS las'} páginas navegando en esta pestaña. ¿Continuar?`)) startCrawl(); },
      qadd: () => queueAdd(),
      qrun: () => queueRun(),
      qclear: () => { if (confirm('¿Vaciar la cola de búsquedas?')) queueClear(); },
      detail: () => enrichDetails(),
      send: () => sendToDashboard(),
      csv: () => download(`urbania-${stamp()}.csv`, toCSV(allListings()), 'text/csv;charset=utf-8'),
      json: () => download(`urbania-${stamp()}.json`, JSON.stringify(exportPayload(), null, 1), 'application/json'),
      copy: () => { GM_setClipboard(JSON.stringify(exportPayload())); toast('JSON copiado. Pégalo en el dashboard (Importar → Pegar).', 'ok'); },
      diag: () => diagnostics(),
      cfg: () => q('.cfg').classList.toggle('on'),
      clear: () => { if (confirm('¿Borrar todos los inmuebles guardados en Tampermonkey?')) { saveDB({ listings: {}, runs: [] }); refresh(); toast('Datos borrados', 'ok'); } },
      open: () => window.open(cfg.dashboardUrl, 'urbania-dashboard'),
    };
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      e.preventDefault();
      const fn = actions[b.getAttribute('data-a')];
      if (fn) Promise.resolve(fn()).catch((err) => { console.error(err); toast('Error: ' + err.message, 'warn'); progress(null); });
    });

    let tt;
    function toast(msg, kind) {
      const t = q('.toast'); t.textContent = msg; t.className = `toast on ${kind || ''}`;
      clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 5200);
    }
    function progress(msg, frac) {
      const p = q('.prog');
      if (msg == null) { p.classList.remove('on'); return; }
      wrap.classList.add('open');
      p.classList.add('on'); q('.prog .msg').textContent = msg; q('.bar i').style.width = Math.min(100, Math.round((frac || 0) * 100)) + '%';
    }
    function launch() {
      const b = q('.launch'); b.classList.remove('fly'); void b.offsetWidth; b.classList.add('fly');
      setTimeout(() => b.classList.remove('fly'), 1400);
    }
    function refresh() {
      const all = allListings();
      const set = (k, v) => { const el = root.querySelector(`[data-k="${k}"]`); if (el) el.textContent = v; };
      const fmt = (n) => n == null ? '–' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : Math.round(n);
      set('page', findCards(document).cards.length);
      set('total', all.length);
      set('dist', new Set(all.map((l) => l.district).filter(Boolean)).size);
      set('ppm', fmt(median(all.filter((l) => l.currency === 'PEN').map(ppm2))));
      set('ppmu', fmt(median(all.filter((l) => l.currency === 'USD').map(ppm2))));
      set('geo', all.filter((l) => l.lat).length);
      const queue = GM_getValue(QUEUE_KEY, []);
      const qp = queue.filter((x) => !x.done).length;
      set('queue', queue.length ? `${qp} pendiente${qp === 1 ? '' : 's'} / ${queue.length}` : '');
      q('.fab .cnt').textContent = all.length > 999 ? '999+' : all.length;
    }
    return { toast, progress, refresh, launch };
  })();

  /* =========================================================================
   * 10. ARRANQUE
   * ========================================================================= */
  GM_registerMenuCommand('🚀 Enviar al dashboard', sendToDashboard);
  GM_registerMenuCommand('⚙️ Configurar URL del dashboard', () => {
    const v = prompt('URL de tu dashboard (Vercel):', cfg.dashboardUrl);
    if (v) { cfg.dashboardUrl = v.trim().replace(/\/+$/, ''); saveCfg(); }
  });
  GM_registerMenuCommand('🧪 Descargar diagnóstico', diagnostics);

  ui.refresh();
  if (GM_getValue(CRAWL_KEY, null)) crawlStep();
  else waitForCards(6000).then(() => { injectBadges(); ui.refresh(); });

  // Re-inyecta badges cuando la página cambia (navegación SPA / scroll infinito)
  let mo;
  new MutationObserver(() => { clearTimeout(mo); mo = setTimeout(() => { injectBadges(); ui.refresh(); }, 800); })
    .observe(document.body, { childList: true, subtree: true });
})();
