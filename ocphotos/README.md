# ocphotos — app nativa de fotos para OpenCloud (Etapa 2)

Extensión web **nativa** de OpenCloud (Vue 3 + `@opencloud-eu/web-pkg`), construida
sobre el skeleton oficial. Sin iframe ni tokens propios: usa la **sesión del host**.
El índice y las miniaturas los sirve el módulo `photos` de
[ocapps](https://github.com/gnacho/ocapps), expuesto en el mismo origen como
`/ocphotos-api/`. Este repo no contiene backend.

## Qué hace (Etapa 2, con backend)

- **Timeline** por **mes y día** (fecha **EXIF de captura**, no mtime) con headers
  sticky y scroll infinito por paginación keyset; miniaturas generadas por el
  backend (incluye **HEIC/HEIF**, que OpenCloud no decodifica).
- **Rewind**: scrubber de años para saltar a cualquier fecha (`/api/timeline/calendar`).
- **Sincronización en vivo**: al abrir la vista pide un rescan (acotado a uno cada
  10 minutos) y después mantiene abierto el stream de avisos del backend
  (`/ocphotos-api/api/stream`, SSE): cuando el índice o los metadatos de tus fotos
  cambian, el servidor avisa y el timeline se recarga solo, sin sondeos ni esperas.
  Si el stream se corta, se reintenta con backoff y al volver se recarga todo por
  si se perdió algún aviso. Sin stream la app sigue funcionando (solo sin avisos).
- **Explore**: hub con buscador por fichero/cámara/ruta y accesos rápidos.
- **Mapa**: marcadores con **miniatura de la foto** (48x48, badge de recuento en
  los grupos) agrupados por lugar (`/api/places`), sobre OpenStreetMap. Clic en un
  marcador abre las fotos de ese sitio. Estilo calcado del mapa de Memories.
- **Favoritos**: marcar/desmarcar desde el visor y listado propio.
- **Ajustes**: la carpeta que recorre el escaneo se elige por usuario desde la app
  (`GET`/`PUT /api/settings`, ocapps#37), con la del servidor como valor por defecto,
  la carpeta efectiva a la vista y la fecha del último escaneo terminado. El nombre se
  valida en el cliente (nada de `..`) y el servidor responde 400 si esa carpeta no existe
  en ninguno de tus espacios.
- **"Un día como hoy"**: tira superior en el Timeline con tarjetas "hace X años"
  (rango ±3 días, como Memories) que saltan a esa fecha, más página propia agrupada
  por año. Si no hay coincidencias del día, cae a **highlights**: mismo mes de años
  anteriores y, si no, las fotos más antiguas (`/api/memories/highlights`).
- **Navegación nativa**: los apartados van en el **sidebar izquierdo del host**
  (`navItems`): Photos, On this day, Explore, Map, Favorites, Settings. Sin barras propias.
- **Visor propio** (a pantalla completa, preview de 2048, favorito, añadir a
  álbum, descarga y datos de captura). Se usa para **todos** los formatos: abrir
  la foto en el visor nativo de OpenCloud sacaba al usuario de la app de fotos
  (es otra app del host), así que no se delega.
- **Álbumes**: crear, renombrar, borrar; abrir un álbum, quitar fotos y añadir
  desde el visor o desde la rejilla del timeline (botón +).
- **Lugares**: agrupación de fotos con GPS por zona (~1 km) con **geocodificación
  inversa** (Nominatim, cacheada en SQLite) y vista con portada.
- **Etiquetas**: manuales (añadir/quitar desde el visor); vista con recuento.
- **Carpetas**: navegación por el árbol de carpetas de OpenCloud (derivado del
  índice) con migas de pan, subcarpetas y fotos.
- **i18n**: traducciones al español en `l10n/translations.json` (sigue el idioma
  del host). Para añadir otro idioma, copia el bloque `es` con las mismas claves y
  los marcadores `%{n}` y `%{month}` intactos. Un test (`src/l10n.spec.ts`) rechaza
  los bloques incompletos. Detalle en el [README raíz](../README.es.md#traducciones).
- Registrada en el **conmutador de aplicaciones** (appMenuItem).

Pendiente: caras/CLIP (microservicio ML).

## Desarrollo

```bash
pnpm install && pnpm build:w     # watch
```

Para probar contra una instancia real, copia `dist/` a la carpeta de apps de OpenCloud y
recarga. No hay entorno Docker en este repo.

## Build e instalación en tu instancia

```bash
pnpm build    # genera dist/ (module federation: manifest.json + js/)
```

Despliegue: servir `dist/` como estático y registrar la app en la configuración
de OpenCloud Web (`apps.yaml` / config del servicio `web`, sección `external_apps`).
El tipo-check pasa limpio (`pnpm check:types`).

## Roadmap

- **Etapa 3**: caras/CLIP (microservicio Python ONNX o immich-machine-learning),
  álbumes (tabla + API en el backend), posters/transcoding de vídeo, sidecars XMP
  para metadatos que sobrevivan a reubicaciones.
