// Sincronización opcional con Supabase (auth por enlace mágico + RLS por usuario).
const CFG_KEY = 'ui-supabase';
let client = null;

export function getConfig() {
  try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {}; } catch { return {}; }
}
export function setConfig(cfg) { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); client = null; }

export async function getClient() {
  const { url, key } = getConfig();
  if (!url || !key) throw new Error('Configura la URL y la anon key de Supabase');
  if (!client) {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    client = createClient(url, key, { auth: { persistSession: true, detectSessionInUrl: true } });
  }
  return client;
}

export async function currentUser() {
  try { const sb = await getClient(); const { data } = await sb.auth.getSession(); return data.session ? data.session.user : null; }
  catch { return null; }
}

export async function sendMagicLink(email) {
  const sb = await getClient();
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
  if (error) throw error;
}

const toRow = (l, owner) => ({
  owner, id: l.id, url: l.url, title: l.title, operation: l.operation, property_type: l.propertyType,
  price: l.price, currency: l.currency, maintenance: l.maintenance, maintenance_currency: l.maintenanceCurrency,
  area_total: l.areaTotal, area_built: l.areaBuilt, bedrooms: int(l.bedrooms), bathrooms: int(l.bathrooms), parking: int(l.parking),
  age_years: int(l.ageYears), district: l.district, city: l.city, address: l.address, lat: l.lat, lng: l.lng,
  publisher: l.publisher, posted_days: int(l.postedDays), is_development: !!l.isDevelopment, images: (l.images || []).slice(0, 8),
  description: (l.description || '').slice(0, 3000), first_seen: l.firstSeen, last_seen: l.lastSeen,
  raw: { history: l.history || [], amenities: l.amenities || null, views: l.views ?? null, province: l.province || null, department: l.department || null, neighborhood: l.neighborhood || null },
});
const int = (v) => (v == null ? null : Math.round(v));

const fromRow = (r) => ({
  id: r.id, url: r.url, title: r.title, operation: r.operation, propertyType: r.property_type, price: r.price, currency: r.currency,
  maintenance: r.maintenance, maintenanceCurrency: r.maintenance_currency, areaTotal: r.area_total, areaBuilt: r.area_built,
  bedrooms: r.bedrooms, bathrooms: r.bathrooms, parking: r.parking, ageYears: r.age_years, district: r.district, city: r.city,
  address: r.address, lat: r.lat, lng: r.lng, publisher: r.publisher, postedDays: r.posted_days, isDevelopment: r.is_development,
  images: r.images || [], description: r.description, firstSeen: r.first_seen, lastSeen: r.last_seen,
  history: (r.raw && r.raw.history) || [],
  province: r.raw && r.raw.province, department: r.raw && r.raw.department, neighborhood: r.raw && r.raw.neighborhood,
});

export async function push(listings, onProgress) {
  const sb = await getClient();
  const user = await currentUser();
  if (!user) throw new Error('Inicia sesión con el enlace mágico primero');
  const rows = listings.map((l) => toRow(l, user.id));
  for (let i = 0; i < rows.length; i += 400) {
    const { error } = await sb.from('listings').upsert(rows.slice(i, i + 400), { onConflict: 'owner,id' });
    if (error) throw error;
    onProgress && onProgress(Math.min(rows.length, i + 400), rows.length);
  }
  return rows.length;
}

export async function pull() {
  const sb = await getClient();
  if (!(await currentUser())) throw new Error('Inicia sesión con el enlace mágico primero');
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('listings').select('*').range(from, from + 999);
    if (error) throw error;
    out.push(...data.map(fromRow));
    if (data.length < 1000) break;
  }
  return out;
}
