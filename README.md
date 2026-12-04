# 🏙️ Urbania Intelligence

Radar de mercado inmobiliario para agentes. Un **userscript de Tampermonkey** captura los avisos de [urbania.pe](https://urbania.pe) (precios, áreas, ubicación, anunciante, etc.). Con un clic los envía a un **dashboard HTML** que se despliega en **Vercel** y puede sincronizarse con **Supabase**.

```
urbania.pe ──(userscript 🏙️)──► 🚀 Lanzar al Dashboard ──► Dashboard (Vercel) ──► ☁️ Supabase (opcional)
                                  │                              │
                                  └─ CSV / JSON                  └─ Excel · CSV · JSON · PDF · PNG · WhatsApp
```

## Estructura

| Ruta | Qué es |
|---|---|
| `userscript/urbania-scraper.user.js` | Script de Tampermonkey (se instala desde el propio dashboard) |
| `index.html`, `assets/` | Dashboard estático (sin build) |
| `assets/js/app.js` | UI, filtros, gráficos (Chart.js), mapa (Leaflet), tablas |
| `assets/js/analytics.js` | Medianas, precio/m², oportunidades, valuador por comparables |
| `assets/js/exporters.js` | Excel multi-hoja, CSV, JSON, PDF, PNG, resumen WhatsApp |
| `assets/js/store.js` | Persistencia local (IndexedDB) e historial de precios |
| `assets/js/supabase.js` | Sincronización con Supabase (login por enlace mágico) |
| `supabase/schema.sql` | Tablas, trigger de historial de precios, vista y RLS |
| `vercel.json` | Configuración de despliegue |

## 1. Desplegar el dashboard en Vercel

1. Entra a [vercel.com/new](https://vercel.com/new) e importa este repositorio.
2. Framework preset: **Other**. No hace falta comando de build ni directorio de salida.
3. Pulsa **Deploy**. Obtendrás una URL del tipo `https://tu-proyecto.vercel.app`.

Para probarlo en local, ejecuta `python3 -m http.server 8080` y abre `http://localhost:8080`.

## 2. Instalar el userscript

1. Instala la extensión [Tampermonkey](https://www.tampermonkey.net/).
2. Abre `https://tu-proyecto.vercel.app/userscript/urbania-scraper.user.js`; Tampermonkey te ofrecerá instalarlo. También puedes copiar el archivo a un script nuevo.
3. Entra a urbania.pe y abre el botón 🏙️ → **⚙️ Ajustes**. Pega la URL de tu dashboard de Vercel y guarda.

## 3. Capturar y enviar

En urbania.pe, abre una búsqueda (por ejemplo *departamentos en venta en Miraflores*) y usa el panel 🏙️:

| Botón | Qué hace |
|---|---|
| 🔍 **Esta página** | Captura los avisos visibles |
| ⚡ **Todas las páginas** | Recorre **todas** las páginas de la búsqueda, sin límite. Reintenta solo ante bloqueos temporales (429/403/5xx), muestra el tiempo restante y, si se corta o lo detienes, **reanuda** desde la última página |
| 🧭 **Modo navegación** | Recorre las páginas navegando en la pestaña. Úsalo si el modo rápido no trae avisos |
| 📍 **Enriquecer fichas** | Abre **todas** las fichas pendientes para obtener coordenadas (para el mapa), antigüedad, amenities, descripción completa y visualizaciones. Guarda por lotes y reintenta las que fallen |
| ➕ **Añadir a cola** / ▶️ **Procesar cola** | Junta varias búsquedas (por ejemplo una por distrito, operación o rango de precio) y las captura todas seguidas, completas |
| 🚀 **Lanzar al Dashboard** | Abre tu dashboard y le transfiere todos los datos (con confirmación de recepción) |
| 📄 CSV · 🧬 JSON · 📋 Copiar | Exportación directa sin pasar por el dashboard |
| 🧪 **Diagnóstico** | Descarga un informe técnico de la página (selectores detectados y HTML de muestra) para ajustar el scraper si urbania cambia su diseño |

**Extras en la página de urbania:** cada aviso muestra un badge con su **precio/m²** y su diferencia frente a la mediana del distrito, y marca 💸 cuando el precio bajó desde la captura anterior.

### Capturar absolutamente todo

- **Sin límites por defecto:** «Máx. páginas» y «Fichas/tanda» valen `0` (= sin límite) en ⚙️ Ajustes. Si tenías guardados los antiguos topes (30 páginas / 40 fichas), el script los elimina solo al actualizarse.
- **Apertura automática de fichas:** activa en ⚙️ Ajustes «Abrir todas las fichas al terminar cada captura» y cada aviso queda con todos sus datos sin pasos extra.
- **Si urbania limita la paginación** de una búsqueda muy grande, el panel te avisa cuando lo capturado queda por debajo del total anunciado. En ese caso divide la búsqueda (por distrito, tipo o rango de precio), añade cada parte con ➕ y pulsa ▶️ **Procesar cola**. Los avisos repetidos se combinan solos.
- **Duración orientativa:** con la pausa por defecto (1,2 s), unas 50 páginas por minuto. La apertura de fichas va a una ficha por pausa (unas 1.000 fichas en ~25 min). Puedes seguir usando otras pestañas mientras tanto.

Los datos se acumulan en Tampermonkey. Si capturas la misma búsqueda en días distintos, se construye el **historial de precios** de cada aviso.

## 4. Qué muestra el dashboard

- **KPIs:** inventario, precio mediano, precio/m² mediano (P25–P75), área, mantenimiento, oportunidades, bajadas de precio y días publicado.
- **Gráficos:** precio/m² por distrito con rango intercuartil (clic para filtrar), distribución de precio/m², área vs. precio con oportunidades resaltadas, dormitorios, tipos, top anunciantes y antigüedad del aviso.
- **Mapa** coloreado por precio/m² (requiere «Enriquecer fichas»).
- **Ranking de distritos** ordenable.
- **🎯 Oportunidades:** avisos bajo la mediana de comparables (mismo distrito, operación y tipo), con un umbral ajustable.
- **🧮 Valuador rápido (ACM):** estima valor y rango a partir de los comparables más parecidos en área y dormitorios.
- **💸 Movimientos de precio** entre capturas.
- **⚖️ Comparador** de hasta 4 avisos.
- **Moneda:** alterna entre US$ y S/ con un tipo de cambio editable.
- **🌓 Tema** claro u oscuro.

Para exportar, usa el **orbe ⇪** (abajo a la derecha). Ofrece Excel multi-hoja (Resumen, Inventario, Distritos, Oportunidades), CSV, JSON, reporte PDF, gráficos en PNG, un resumen listo para WhatsApp y subida a Supabase.

Para importar, tienes tres caminos: el userscript (🚀), arrastrar un `.json`/`.csv` a la página, o pegar el JSON.

Si quieres explorar sin capturar nada, pulsa **✨ datos demo**. Son datos simulados y se indican como tales.

## 5. Supabase (opcional)

1. Crea un proyecto en [supabase.com](https://supabase.com).
2. Ve a **SQL Editor**, pega el contenido de `supabase/schema.sql` y pulsa **Run**.
3. En **Authentication → URL Configuration**, añade la URL de Vercel a *Site URL / Redirect URLs*.
4. En el dashboard abre **Supabase** y pega la URL del proyecto y la *anon public key* (*Settings → API*). Escribe tu email y pulsa **Enviar enlace**.
5. Abre el enlace del correo **en el mismo navegador**. Luego usa **⇪ Sincronizar** o **⤓ Descargar**.

Cada usuario solo ve sus datos gracias a Row Level Security. Un trigger registra cada cambio de precio en `price_history`, y la vista `district_metrics` entrega las medianas por distrito.

## Notas

- El scraper usa varias estrategias en cascada: el JSON embebido de la página, los atributos `data-qa` de las tarjetas y una heurística genérica. Si urbania cambia su HTML y algo deja de capturarse, ejecuta **🧪 Diagnóstico** y usa ese archivo para ajustar los selectores.
- Respeta los términos de uso de urbania.pe. Mantén pausas razonables entre páginas (por defecto 1,2 s) y usa los datos para tu análisis profesional.
- Los precios publicados son precios de oferta, no de cierre. Verifica siempre con el aviso original.
