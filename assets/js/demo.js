// Generador de datos SIMULADOS para explorar el dashboard sin capturas reales.
// Los valores base son aproximaciones ilustrativas, no datos de mercado.

const DISTRICTS = [
  ['Miraflores', -12.1211, -77.0297, 2300],
  ['San Isidro', -12.0977, -77.0365, 2450],
  ['Barranco', -12.1490, -77.0210, 2250],
  ['Santiago de Surco', -12.1440, -76.9930, 1850],
  ['San Borja', -12.1010, -76.9990, 1900],
  ['La Molina', -12.0830, -76.9350, 1700],
  ['Jesús María', -12.0770, -77.0450, 1600],
  ['Magdalena del Mar', -12.0910, -77.0700, 1650],
  ['Lince', -12.0850, -77.0340, 1500],
  ['Pueblo Libre', -12.0740, -77.0630, 1550],
  ['San Miguel', -12.0770, -77.0880, 1450],
  ['Surquillo', -12.1130, -77.0180, 1500],
  ['Chorrillos', -12.1700, -77.0150, 1300],
  ['Los Olivos', -11.9900, -77.0700, 1050],
  ['Ate', -12.0260, -76.9180, 1000],
];
const PUBLISHERS = ['Inmobiliaria Andina', 'Grupo Costanera', 'Habitat Lima', 'Propietario directo', 'Altura Desarrollos', 'Casa & Co.', 'Brisa Inmobiliaria', 'Nexo Propiedades', 'Vértice Real Estate', 'Lima Homes'];
const STREETS = ['Av. Larco', 'Calle Las Begonias', 'Av. Benavides', 'Jr. Los Pinos', 'Av. Javier Prado', 'Calle Schell', 'Av. Primavera', 'Jr. Huiracocha', 'Av. Brasil', 'Calle Alcanfores', 'Av. La Mar', 'Av. Pardo'];

function rnd(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
function gauss(r) { return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r()); }

export function makeDemo(n = 420) {
  const r = rnd(20261204);
  const now = Date.now();
  const out = [];
  for (let i = 0; i < n; i++) {
    const [district, lat0, lng0, base] = DISTRICTS[Math.floor(Math.pow(r(), 1.3) * DISTRICTS.length)];
    const op = r() < 0.72 ? 'venta' : 'alquiler';
    const tr = r();
    const type = tr < 0.7 ? 'departamento' : tr < 0.85 ? 'casa' : tr < 0.93 ? 'oficina' : 'terreno';
    const beds = type === 'departamento' ? 1 + Math.floor(r() * 3.6) : type === 'casa' ? 3 + Math.floor(r() * 3) : null;
    let areaM2 = type === 'departamento' ? 45 + beds * 28 + gauss(r) * 15 : type === 'casa' ? 160 + r() * 260 : type === 'oficina' ? 40 + r() * 180 : 150 + r() * 600;
    areaM2 = Math.max(28, Math.round(areaM2));
    const typeMult = type === 'casa' ? 0.85 : type === 'oficina' ? 1.05 : type === 'terreno' ? 0.75 : 1;
    let ppmUSD = base * typeMult * (1 + gauss(r) * 0.14);
    if (r() < 0.06) ppmUSD *= 0.72; // algunas gangas
    const priceUSD = ppmUSD * areaM2;
    const usd = op === 'venta' ? r() < 0.85 : r() < 0.25;
    let price = op === 'venta' ? priceUSD : priceUSD * 0.0048 * 3.75; // alquiler ≈ 0.48% mensual
    if (!usd) price = op === 'venta' ? price * 3.75 : price;
    else if (op === 'alquiler') price = price / 3.75;
    price = Math.round(price / (op === 'venta' ? 500 : 50)) * (op === 'venta' ? 500 : 50);
    const posted = Math.floor(Math.pow(r(), 2) * 180);
    const firstSeen = new Date(now - (posted + 2) * 864e5).toISOString();
    const history = [{ t: firstSeen, price, currency: usd ? 'USD' : 'PEN' }];
    let cur = price;
    if (r() < 0.12) { cur = Math.round(price * (0.9 + r() * 0.07)); history.push({ t: new Date(now - r() * 20 * 864e5).toISOString(), price: cur, currency: usd ? 'USD' : 'PEN' }); }
    const id = String(140000000 + Math.floor(r() * 9e6));
    out.push({
      id,
      url: null, // datos simulados: sin enlace real
      title: `${type[0].toUpperCase() + type.slice(1)} ${beds ? beds + ' dorm. ' : ''}en ${district}`,
      operation: op, propertyType: type,
      price: cur, currency: usd ? 'USD' : 'PEN',
      maintenance: type === 'departamento' ? Math.round((150 + areaM2 * 3 + r() * 200) / 10) * 10 : null, maintenanceCurrency: 'PEN',
      areaTotal: type === 'casa' || type === 'terreno' ? Math.round(areaM2 * (1 + r() * 0.4)) : areaM2,
      areaBuilt: type === 'terreno' ? null : areaM2,
      bedrooms: beds, bathrooms: beds ? Math.max(1, beds - (r() < 0.5 ? 1 : 0)) : null,
      parking: type === 'terreno' ? null : Math.floor(r() * 3),
      ageYears: r() < 0.25 ? 0 : Math.floor(r() * 30),
      district, city: 'Lima',
      address: `${STREETS[Math.floor(r() * STREETS.length)]} ${100 + Math.floor(r() * 1800)}`,
      lat: lat0 + gauss(r) * 0.008, lng: lng0 + gauss(r) * 0.008,
      publisher: PUBLISHERS[Math.floor(Math.pow(r(), 1.6) * PUBLISHERS.length)],
      postedDays: posted,
      isDevelopment: r() < 0.08,
      images: [],
      firstSeen, lastSeen: new Date(now).toISOString(), scrapedAt: new Date(now).toISOString(),
      history, source: 'demo',
    });
  }
  return out;
}
