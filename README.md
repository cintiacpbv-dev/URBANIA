# Urbania Intelligence

Radar de mercado inmobiliario para agentes. Un **userscript de Tampermonkey** captura los avisos de [urbania.pe](https://urbania.pe) (precios, áreas, ubicación, anunciante, etc.). Con un clic los envía a un **dashboard HTML** que se despliega en **Vercel** y puede sincronizarse con **Supabase**.

```
urbania.pe ── Capturador (Tampermonkey) ── «Capturar todo y enviar» ──► Tablero (Vercel) ──► Supabase (opcional)
                    │                                                        │
                    └─ Respaldo JSON                                         └─ Excel · CSV · JSON · PDF · PNG
```

## Estructura

| Ruta | Qué es |
|---|---|
| `userscript/urbania-scraper.user.js` | Capturador para Tampermonkey (se instala desde el propio tablero) |
| `index.html`, `assets/` | Dashboard estático (sin build) |
| `assets/js/app.js` | UI, filtros, gráficos (Chart.js), mapa (Leaflet), tablas |
| `assets/js/analytics.js` | Medianas, precio/m², clasificación, oportunidades y valuación por comparables |
| `assets/js/exporters.js` | Excel multi-hoja, CSV, JSON, PDF, PNG y resumen para cliente |
| `assets/js/store.js` | Persistencia local (IndexedDB) e historial de precios |
| `assets/js/supabase.js` | Sincronización con Supabase (login por enlace mágico) |
| `supabase/schema.sql` | Tablas, trigger de historial de precios, vista y RLS |
| `vercel.json` | Configuración de despliegue |

## 1. Desplegar el dashboard en Vercel

1. Entra a [vercel.com/new](https://vercel.com/new) e importa este repositorio.
2. Framework preset: **Other**. No hace falta comando de build ni directorio de salida.
3. Pulsa **Deploy**. Obtendrás una URL del tipo `https://tu-proyecto.vercel.app`.

Tablero desplegado: **https://urbaniaprueba.vercel.app**. Para probarlo en local, ejecuta `python3 -m http.server 8080` y abre `http://localhost:8080`.

## 2. Instalar el capturador

1. Instala la extensión [Tampermonkey](https://www.tampermonkey.net/).
2. Abre `https://raw.githubusercontent.com/cintiacpbv-dev/urbania/HEAD/userscript/urbania-scraper.user.js` (o la copia en `https://urbaniaprueba.vercel.app/userscript/urbania-scraper.user.js`). Tampermonkey te ofrecerá instalarlo.
3. La URL del tablero (`https://urbaniaprueba.vercel.app`) ya viene configurada. Puedes cambiarla en **Ajustes** del capturador y pulsar **Probar** para verificarla.

### Actualizaciones automáticas desde GitHub

- El capturador se actualiza desde el archivo publicado en GitHub (`@updateURL`), no desde Vercel.
- Cada vez que se sube un cambio de `userscript/urbania-scraper.user.js` a la rama principal, la acción **Versión del capturador** (`.github/workflows/userscript-version.yml`) incrementa `@version` si no se hizo a mano. Tampermonkey solo actualiza cuando la versión sube.
- Tampermonkey instala la versión nueva por su cuenta según su intervalo de revisión. Para que sea más frecuente: Tampermonkey → Configuración → modo *Avanzado* → **Comprobar actualizaciones de scripts** → *Cada 6 horas* (o menos).
- Además, al abrir urbania.pe el capturador consulta GitHub (cada 30 min como máximo). Si hay una versión nueva, aparece un aviso en el panel con el botón **Actualizar** y un punto azul en el botón *Capturador*. También está **Buscar actualización** en el pie del panel y en el menú de Tampermonkey.

## Velocidad de lectura

Desde la versión 3.0 el capturador descarga **varias páginas y varios distritos a la vez** (antes, una página cada ~1,7 s). En pruebas con latencia de 250 ms por página:

| Prueba | Antes | Ahora (Rápida) | Ahora (Máxima) |
|---|---|---|---|
| 12 distritos, 1.890 avisos | 116,8 s | 4,7 s | — |
| 8 distritos, 13.500 avisos | ~790 s | 20,9 s | 10,5 s |

- La cantidad de solicitudes simultáneas se ajusta sola: sube mientras urbania responde bien y baja a la mitad, con una pausa breve, si responde 429/403/503 o muestra la verificación de Cloudflare.
- Si la descarga en segundo plano queda bloqueada, una búsqueda individual termina abriendo las páginas en la pestaña; una captura por zona hace una pausa de 30 s y sigue con una solicitud a la vez.
- En **Ajustes → Velocidad**: *Máxima* (hasta 16 a la vez), *Rápida* (hasta 10, predeterminada), *Normal* (hasta 4) o *Prudente* (1 por vez, como antes).
- Las fichas completas también se abren en paralelo.

## 3. Capturar una provincia completa

Desde cualquier página de urbania.pe (también la de inicio), en **Provincia completa** elige **Lima Metropolitana y Callao** (opción predeterminada, 51 distritos) o cualquier departamento y provincia del Perú, marca venta y/o alquiler y pulsa **Capturar … y enviar**.

- Con el selector de distritos puedes capturar **todos**, **uno solo** o **los que marques** (con buscador; «Todos» / «Ninguno»). Capturar solo lo que necesitas es mucho más rápido.
- El capturador genera una búsqueda por cada distrito de la provincia (catálogo de ubigeo del INEI incluido) y recorre **todas** sus páginas.
- Reconoce el formato de las URLs de urbania a partir de enlaces reales del sitio y lo verifica con una búsqueda de prueba.
- Si una búsqueda no deja ver todos sus resultados, la divide sola por tipo de inmueble.
- Las búsquedas vacías o redirigidas a otra zona se omiten. Las que fallan se reintentan al final.
- Cada aviso queda con su distrito, provincia, departamento y urbanización, aunque la tarjeta muestre primero la urbanización.
- Si se detiene, el botón pasa a **Continuar … (N búsquedas pendientes)**.

## Importar respaldos

En el tablero, **Importar** (o arrastra los archivos a la ventana) acepta:

- el **Respaldo JSON** descargado desde el panel del capturador (`urbania-respaldo-….json`), de cualquier versión;
- los JSON y CSV exportados por el propio tablero;
- **varios archivos a la vez**: los avisos repetidos se combinan y los cambios de precio quedan en el historial.

Al importar respaldos antiguos se corrige el distrito con el catálogo de ubigeo (por ejemplo «Chacarilla del Estanque, Santiago de Surco» queda como distrito *Santiago de Surco* y urbanización *Chacarilla del Estanque*) y se completan provincia y departamento. Si por error se elige el archivo de Diagnóstico, el tablero lo indica.

## Tablero: base de datos y rentabilidad

- **Base de datos consolidada**: todos los avisos capturados en una hoja tipo Excel. Cada encabezado tiene orden y filtro: lista de valores con buscador (como el autofiltro de Excel) para texto, y mínimo/máximo para números. Los filtros activos aparecen como etiquetas que se quitan con un clic. Se puede elegir qué columnas ver, buscar en todas a la vez y alternar entre *Todos los avisos* y *Con filtros del tablero*.
- **Exportar vista a Excel / CSV**: exporta exactamente lo que se ve (filas filtradas, columnas visibles, mismo orden), con filtros en los encabezados del Excel.
- **Excel consolidado** (menú Exportar): hoja *Base consolidada* con todos los avisos y todas sus columnas, más *Vista filtrada*, *Rentabilidad*, *Clasificación*, *Tipo x operación*, *Distritos* y *Oportunidades*, todas con autofiltro.
- **Rentabilidad por alquiler**: rentabilidad bruta anual y años de recuperación por distrito, cruzando la mediana del alquiler por m² con la de venta por m².
- **Filtro por provincia**: en el selector de distritos, *Solo Lima* / *Solo Callao*.

## 4. Capturar la búsqueda abierta

En urbania.pe abre una búsqueda de resultados y pulsa **Capturador** (esquina inferior derecha).

| Acción | Qué hace |
|---|---|
| **Capturar todo y enviar** | Abre el tablero, recorre **todas** las páginas de la búsqueda y, si lo activaste, abre cada ficha. Al terminar entrega todos los avisos, que el tablero clasifica automáticamente. El progreso se ve en el panel y en la ventana del tablero |
| **Solo capturar** | Igual, pero sin enviar; los avisos quedan guardados en el capturador |
| **Enviar al tablero** | Envía todo lo guardado |
| **Añadir búsqueda** (cola) | Junta varias búsquedas (por distrito, tipo, operación o rango de precio). Con búsquedas en cola, el botón principal las captura todas antes de enviar |

Además:

- **Interrupciones:** si la captura se corta o pulsas «Detener», al volver a capturar te ofrece reanudar desde la última página.
- **Bloqueos temporales:** reintenta automáticamente ante respuestas 429, 403 o 5xx.
- **Páginas generadas en el navegador:** si las páginas descargadas no traen avisos, cambia solo a recorrido por navegación.
- **Ficha completa** (Ajustes): obtiene coordenadas para el mapa, antigüedad, amenities, descripción completa y visualizaciones.
- **URL del tablero:** antes de enviar comprueba que responde. Si no (por ejemplo, `DEPLOYMENT_NOT_FOUND`), abre los ajustes y explica el error.
- **Respaldo JSON y Diagnóstico** (pie del panel): el diagnóstico sirve para ajustar los selectores si urbania cambia su HTML.

### Si urbania limita la paginación

Si el panel avisa que lo capturado queda por debajo del total anunciado, divide la búsqueda (por distrito o rango de precio), añade cada parte a la cola y usa el botón principal. Los avisos repetidos se combinan solos.

## 4. Qué muestra el tablero

- **Resumen:** nota de la última carga e indicadores (inventario, precio mediano, precio/m², área, mantenimiento, oportunidades, reducciones de precio y días publicado).
- **Clasificación:**
  - Posición de cada aviso frente a comparables del mismo distrito, operación y tipo: oportunidad, bajo mercado, en mercado, sobre mercado o muy sobre mercado.
  - Segmento de precio (cuartiles de precio/m²), tamaño y antigüedad del aviso.
  - Matriz tipo × operación.
  - Cada categoría se puede pulsar para filtrar.
- **Mercado:** precio/m² por distrito con rango intercuartil, distribución, área vs. precio, dormitorios y anunciantes.
- **Mapa** (si hay coordenadas), **Distritos**, **Oportunidades**, **Valuación por comparables**, **Movimientos de precio** e **Inventario** con comparador.
- **Exportar:** Excel completo (inventario con clasificación, clasificación, tipo × operación, distritos y oportunidades), informe PDF, resumen para cliente, CSV, JSON, gráficos PNG y sincronización con Supabase.

### Almacenamiento

Todo lo recibido se guarda **en el navegador** (IndexedDB) con su historial de precios, y se conserva aunque cierres la ventana. No hace falta Supabase para usarlo.

La barra lateral indica cuántos avisos hay guardados y cuántos faltan por subir. Cuando configures Supabase, **Sincronizar** sube todo lo acumulado. A partir de ahí, cada nueva carga se sincroniza sola si hay sesión iniciada. Si Supabase falla, los datos siguen guardados localmente.

## 5. Supabase (opcional)

1. Crea un proyecto en [supabase.com](https://supabase.com).
2. Ve a **SQL Editor**, pega el contenido de `supabase/schema.sql` y pulsa **Run**.
3. En **Authentication → URL Configuration**, añade la URL de Vercel a *Site URL / Redirect URLs*.
4. En el dashboard abre **Supabase** y pega la URL del proyecto y la *anon public key* (*Settings → API*). Escribe tu email y pulsa **Enviar enlace**.
5. Abre el enlace del correo **en el mismo navegador**. Luego usa **⇪ Sincronizar** o **⤓ Descargar**.

Cada usuario solo ve sus datos gracias a Row Level Security. Un trigger registra cada cambio de precio en `price_history`, y la vista `district_metrics` entrega las medianas por distrito.

## Notas

- El scraper usa varias estrategias en cascada: el JSON embebido de la página, los atributos `data-qa` de las tarjetas y una heurística genérica. Si urbania cambia su HTML y algo deja de capturarse, ejecuta **Diagnóstico** y usa ese archivo para ajustar los selectores.
- Respeta los términos de uso de urbania.pe. Mantén pausas razonables entre páginas (por defecto 1,2 s) y usa los datos para tu análisis profesional.
- Los precios publicados son precios de oferta, no de cierre. Verifica siempre con el aviso original.
