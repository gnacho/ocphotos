import { computed, ref } from 'vue'
import { useAuthStore } from '@opencloud-eu/web-pkg'
import { CLIENT_HEADER, CLIENT_ID, startLiveUpdates } from './useLiveUpdates'
import { photoDayKey, photoLocalDate } from '../lib/photoTime'

// backend del servicio de fotos (mismo origen). Mantiene el índice (EXIF, geo,
// favoritos) y sirve miniaturas (incluido HEIC) y originales.
const SERVICE_BASE = '/ocphotos-api'
const PAGE_SIZE = 300

/** Texto presentable de un fallo de red, para pintarlo en la vista en vez de dejarla en blanco. */
export const errorMessage = (e: unknown): string =>
  (e as { message?: string } | null)?.message ?? String(e)

export interface Photo {
  id: number
  path: string
  name: string
  mediaType: string
  isVideo: boolean
  takenAt: number // segundos
  takenOffset?: number // offset UTC de la cámara en segundos (Tokio = 32400); ausente sin EXIF
  spaceId?: string
  spaceName?: string
  spaceType?: string
  width: number
  height: number
  camera?: string
  lens?: string
  iso?: number
  aperture?: string
  shutter?: string
  focal?: string
  lat?: number
  lon?: number
  size: number
  favorite: boolean
  archived: boolean
}

/**
 * Lo único que hace falta para pedir una miniatura. Las portadas de álbum y de
 * lugar llegan como un id suelto, y antes se disfrazaban de `Photo` con un cast.
 */
export interface ThumbTarget {
  id: number
}

export interface DayBucket {
  key: string // yyyy-mm-dd
  date: Date
  photos: Photo[]
}

export interface Album {
  id: number
  name: string
  count: number
  coverId?: number
}

export interface Place {
  lat: number
  lon: number
  count: number
  coverId: number
  name?: string
}

export interface Tag {
  name: string
  count: number
}

export interface FolderEntry {
  name: string
  path: string
  count: number
}

export interface FolderListing {
  path: string
  folders: FolderEntry[]
  assets: Photo[]
}

/** Espacio (drive) de OpenCloud con fotos indexadas: personal, proyecto o compartido. */
export interface Space {
  id: string
  name: string
  type: string
  count: number
}

export interface CalendarMonth {
  month: number
  count: number
}

export interface CalendarYear {
  year: number
  count: number
  months: CalendarMonth[]
}

interface ApiAsset {
  id: number
  path: string
  filename: string
  mediaType: string
  takenAt: number
  takenOffset?: number
  spaceId?: string
  spaceName?: string
  spaceType?: string
  width: number
  height: number
  camera?: string
  lens?: string
  iso?: number
  aperture?: string
  shutter?: string
  focal?: string
  lat?: number
  lon?: number
  size: number
  favorite: boolean
  archived?: boolean
}

const toPhoto = (a: ApiAsset): Photo => ({
  id: a.id,
  path: a.path,
  name: a.filename,
  mediaType: a.mediaType,
  isVideo: a.mediaType === 'video',
  takenAt: a.takenAt,
  takenOffset: a.takenOffset,
  spaceId: a.spaceId,
  spaceName: a.spaceName,
  spaceType: a.spaceType,
  width: a.width,
  height: a.height,
  camera: a.camera,
  lens: a.lens,
  iso: a.iso,
  aperture: a.aperture,
  shutter: a.shutter,
  focal: a.focal,
  lat: a.lat,
  lon: a.lon,
  size: a.size,
  favorite: a.favorite,
  archived: !!a.archived
})

const state = {
  photos: ref<Photo[]>([]),
  loading: ref(false),
  error: ref<string | null>(null),
  exhausted: ref(false),
  startAt: ref<number | null>(null), // null = desde ahora (Rewind)
  // espacio seleccionado en el timeline ('' = todos: personal, proyectos y compartidos)
  space: ref<string>(''),
  initialized: false
}

// blob URLs en memoria por sesión (los <img> no pueden llevar el Bearer)
const previews = ref<Record<string, string>>({})
const originals = ref<Record<string, string>>({})

// Los blob URLs se quedan en memoria hasta que se revocan, y estos dos caches son
// de módulo: antes no se revocaba ninguno, así que una pestaña abierta acumulaba
// una miniatura por foto vista y un fichero entero por original abierto hasta
// quedarse sin memoria (issue #172). Ahora cada cache tiene su techo y se vacía
// por orden de último uso.
const PREVIEW_BUDGET_BYTES = 256 * 1024 * 1024
const ORIGINALS_KEPT = 3
// Peticiones de miniatura en vuelo a la vez. Por encima del límite de conexiones
// del navegador, el resto esperaba en cola consumiendo su propio límite de tiempo
// y acababa cancelado sin haber salido nunca (issue #173).
const MAX_PARALLEL_THUMBS = 6

const previewBytes = new Map<string, number>()
let previewTotal = 0
const originalOrder: string[] = []
// Número de la última carga del timeline: solo esa puede tocar el estado.
let loadSeq = 0
// Deduplicación de peticiones de miniatura: es de módulo porque el cache también
// lo es, y dos vistas montadas a la vez pedían la misma clave por separado.
const inFlight = new Map<string, Promise<string>>()

/** Marca la clave como recién usada (la última en salir del cache). */
const touchPreview = (key: string): void => {
  const bytes = previewBytes.get(key)
  if (bytes === undefined) return
  previewBytes.delete(key)
  previewBytes.set(key, bytes)
}

const dropPreview = (key: string): void => {
  const url = previews.value[key]
  if (url) URL.revokeObjectURL(url)
  previewTotal -= previewBytes.get(key) ?? 0
  previewBytes.delete(key)
  delete previews.value[key]
}

/** Revoca las miniaturas menos usadas hasta volver por debajo del presupuesto. */
const trimPreviews = (): void => {
  while (previewTotal > PREVIEW_BUDGET_BYTES) {
    const oldest = previewBytes.keys().next()
    if (oldest.done) break
    dropPreview(oldest.value)
  }
}

const rememberOriginal = (key: string): void => {
  originalOrder.push(key)
  while (originalOrder.length > ORIGINALS_KEPT) {
    const stale = originalOrder.shift()
    if (!stale) break
    const url = originals.value[stale]
    if (url) URL.revokeObjectURL(url)
    delete originals.value[stale]
  }
}

let activeThumbs = 0
const thumbQueue: (() => void)[] = []

/**
 * Reserva un hueco de descarga. El límite de tiempo de `api()` arranca al llamar,
 * así que las peticiones se encolan AQUÍ y no en el navegador: de otro modo
 * agotaban el tiempo esperando turno y la celda se quedaba en blanco para siempre.
 */
const acquireThumbSlot = (): Promise<void> => {
  if (activeThumbs < MAX_PARALLEL_THUMBS) {
    activeThumbs++
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    thumbQueue.push(() => {
      activeThumbs++
      resolve()
    })
  })
}

const releaseThumbSlot = (): void => {
  activeThumbs--
  thumbQueue.shift()?.()
}

/** Revoca todo lo cacheado. Pensado para el cierre de sesión y para los tests. */
export function releaseBlobCaches(): void {
  for (const key of [...previewBytes.keys()]) dropPreview(key)
  for (const key of Object.keys(previews.value)) dropPreview(key)
  for (const [key, url] of Object.entries(originals.value)) {
    if (url) URL.revokeObjectURL(url)
    delete originals.value[key]
  }
  originalOrder.length = 0
  previewTotal = 0
}

/**
 * Error de la API que conserva el código HTTP. Hace falta para distinguir "esta
 * ruta no existe en este backend" (404) del resto de fallos: la extensión y
 * ocapps se actualizan por separado, así que la extensión nueva se puede
 * encontrar un backend que todavía no publica un endpoint.
 */
/** Ajustes propios del usuario (GET/PUT /api/settings, issues ocapps#37 y #187). */
export interface PhotoSettings {
  /** Lo que el usuario eligió (forma antigua, una sola carpeta). */
  scanRoot: string
  /** Carpetas elegidas (#187). Vacía = hereda la del servidor. */
  scanRoots: string[]
  /** El del despliegue, para poder etiquetar el campo vacío con la verdad. */
  defaultScanRoot: string
  /** El que el próximo escaneo recorrerá de verdad (primera de la lista). */
  effectiveScanRoot: string
  /** Todos los que el próximo escaneo recorrerá de verdad. */
  effectiveScanRoots: string[]
  /** Subcarpetas bajo las elegidas que el escaneo no recorre. */
  ignoredFolders: string[]
  /** Segundos; null mientras no haya terminado ningún escaneo. */
  lastScanAt: number | null
}

/** Cuerpo de PUT /api/settings: un campo ausente no se toca, uno vacío se limpia. */
export interface PhotoSettingsUpdate {
  scanRoot?: string
  scanRoots?: string[]
  ignoredFolders?: string[]
}

/**
 * Normaliza la respuesta del backend. Las listas nuevas se rellenan a partir
 * de lo antiguo cuando el backend todavía no las manda: una pestaña nueva
 * contra un backend viejo se queda sin el selector, no con "undefined".
 */
const toPhotoSettings = (json: Partial<PhotoSettings>): PhotoSettings => {
  const effectiveScanRoot = json.effectiveScanRoot ?? json.defaultScanRoot ?? ''
  const effectiveScanRoots = Array.isArray(json.effectiveScanRoots)
    ? json.effectiveScanRoots
    : effectiveScanRoot === ''
      ? []
      : [effectiveScanRoot]
  return {
    scanRoot: json.scanRoot ?? '',
    scanRoots: Array.isArray(json.scanRoots) ? json.scanRoots : [],
    defaultScanRoot: json.defaultScanRoot ?? '',
    effectiveScanRoot,
    effectiveScanRoots,
    ignoredFolders: Array.isArray(json.ignoredFolders) ? json.ignoredFolders : [],
    lastScanAt: json.lastScanAt ?? null
  }
}

/**
 * Una carpeta ignorada tiene que estar DENTRO de alguna de las escaneadas, que
 * es la misma regla que aplica el backend (store.FolderUnderAnyRoot). Se
 * comprueba aquí para decirlo en castellano sin un viaje al servidor.
 */
export const folderUnderAnyRoot = (folder: string, roots: string[]): boolean =>
  roots.some((root) => {
    if (root === '' || root === '/') return folder !== '' && folder !== '/'
    return folder !== root && folder.startsWith(root + '/')
  })

/** Una carpeta ignorada no puede ser "" ni "/": no se ignora el espacio entero. */
export const invalidIgnoredFolderFormat = (folder: string): boolean =>
  folder.trim() === '' || folder.replace(/\//g, '') === '' || invalidScanRootFormat(folder)

/**
 * Formato inválido de carpeta, comprobado AQUÍ y no solo en el servidor.
 *
 * Dos razones. La respuesta de error del backend viene en inglés y pintarla tal
 * cual es el defecto que ya tenemos abierto en otra app; y un fallo de formato
 * no necesita un viaje al servidor para saberse. El servidor vuelve a
 * rechazarlo igualmente: esto es comodidad, no la única defensa.
 *
 * Las mismas reglas que store.NormaliseScanRoot: nada de "." ni "..", ni
 * barras invertidas, ni segmentos vacíos. "" y "/" son válidos (sin configurar
 * y espacio entero).
 */
export const invalidScanRootFormat = (root: string): boolean => {
  const t = root.trim()
  if (t === '' || t.replace(/\//g, '') === '') return false
  if (t.includes('\\')) return true
  return t
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .some((seg) => seg.trim() === '' || seg.trim() === '.' || seg.trim() === '..')
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** Una ruta que este backend no conoce: toca el camino antiguo. */
const isMissingRoute = (e: unknown): boolean => e instanceof ApiError && e.status === 404

export function usePhotoLibrary() {
  const authStore = useAuthStore()

  /**
   * Petición a la API con límite de tiempo. Sin él, una petición colgada deja
   * la vista en "Cargando…" para siempre: sin rejilla, sin scroll y sin ningún
   * error que lo explique.
   */
  const api = async (
    path: string,
    init?: RequestInit,
    opts: { timeoutMs?: number } = {}
  ): Promise<Response> => {
    const token = authStore.accessToken
    const ctl = new AbortController()
    // 20 s es el tope de una llamada de API, no de bajarse un original: un vídeo
    // de 300 MB por una línea lenta tarda más y se abortaba a media descarga sin
    // decir nada. Esas rutas piden `timeoutMs: 0` y van sin reloj (issue #177).
    const timeoutMs = opts.timeoutMs ?? 20000
    const timer = timeoutMs > 0 ? setTimeout(() => ctl.abort(), timeoutMs) : null
    try {
      const res = await fetch(`${SERVICE_BASE}${path}`, {
        ...init,
        signal: init?.signal ?? ctl.signal,
        headers: {
          ...(init?.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${token}`,
          // Identifica a ESTA pestaña: los eventos que provoca se devuelven
          // marcados y no se recarga lo que ya está en pantalla.
          [CLIENT_HEADER]: CLIENT_ID
        }
      })
      if (!res.ok) throw new ApiError(`${path} -> ${res.status}`, res.status)
      // Un host sin la ruta publicada responde el index.html del SPA con un
      // 200, y el fallo salía como "Unexpected token '<'": sin pista de qué
      // falta ni de dónde mirarlo.
      const contentType = res.headers?.get('content-type') ?? ''
      if (contentType.includes('text/html')) {
        throw new Error(
          'The photos backend is not reachable at /ocphotos-api: the server answered with an HTML page. ' +
            'Publish /ocphotos-api/ to ocapps (https://github.com/gnacho/ocapps/blob/main/deploy/README.md).'
        )
      }
      return res
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        throw new Error(`${path} -> sin respuesta del servidor (${Math.round(timeoutMs / 1000)} s)`)
      }
      throw e
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  const loadPage = async (reset = false) => {
    if (!reset && state.loading.value) return
    // Empezar de nuevo no espera a la carga en curso: era de otro espacio o de
    // otra fecha, y su respuesta se descarta al llegar.
    const seq = ++loadSeq
    state.loading.value = true
    state.error.value = null
    try {
      const q = new URLSearchParams({ limit: String(PAGE_SIZE) })
      if (state.space.value) q.set('space', state.space.value)
      const last = state.photos.value[state.photos.value.length - 1]
      if (!reset && last) {
        q.set('before_taken', String(last.takenAt))
        q.set('before_id', String(last.id))
      } else if (reset && state.startAt.value) {
        // Rewind: empezar en (o antes de) la fecha elegida
        q.set('before_taken', String(state.startAt.value + 1))
        q.set('before_id', String(2 ** 62 - 1))
      }
      const res = await api(`/api/assets?${q.toString()}`)
      const json = (await res.json()) as { assets?: ApiAsset[] }
      if (seq !== loadSeq) return
      const list = (json.assets ?? []).map(toPhoto)
      state.photos.value = reset ? list : [...state.photos.value, ...list]
      state.exhausted.value = list.length < PAGE_SIZE
    } catch (e: any) {
      if (seq === loadSeq) state.error.value = errorMessage(e)
    } finally {
      if (seq === loadSeq) state.loading.value = false
    }
  }

  const init = async () => {
    if (state.initialized) return
    state.initialized = true
    await loadPage(true)
  }

  const loadMore = () => (state.exhausted.value ? Promise.resolve() : loadPage(false))

  const rescan = async () => {
    try {
      await api('/api/admin/rescan', { method: 'POST' })
    } catch {
      /* el scan corre en segundo plano */
    }
    state.exhausted.value = false
    await loadPage(true)
  }

  // --- Ajustes del usuario (ocapps#37, ocapps#187) ---
  const fetchSettings = async (): Promise<PhotoSettings> => {
    const res = await api('/api/settings')
    return toPhotoSettings((await res.json()) as Partial<PhotoSettings>)
  }

  /**
   * Guarda lo que venga en `update`. Un campo ausente se deja como estaba y
   * uno vacío se limpia: la lista vacía devuelve al usuario a la carpeta del
   * servidor, que es una intención distinta de no tocarla, por eso se envía
   * SIEMPRE el campo que se cambia y nunca se omite del cuerpo.
   */
  const saveSettings = async (update: PhotoSettingsUpdate): Promise<PhotoSettings> => {
    const res = await api('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(update)
    })
    return toPhotoSettings((await res.json()) as Partial<PhotoSettings>)
  }

  /** Forma antigua (una sola carpeta): se mantiene para no romper llamadas. */
  const saveScanRoot = (root: string): Promise<PhotoSettings> => saveSettings({ scanRoot: root })

  /** Rewind: salta a una fecha (segundos) y recarga el timeline desde ahí. */
  const jumpTo = async (ts: number | null) => {
    state.startAt.value = ts
    state.exhausted.value = false
    await loadPage(true)
  }

  // --- sincronización en vivo: recoge fotos subidas a OpenCloud ---
  let watching = false
  let lastScanRequest = 0
  let stopLive: (() => void) | null = null
  let reloadTimer: number | null = null

  /**
   * El escaneo completo del espacio es caro (miles de PROPFINDs), así que se
   * pide como mucho cada SCAN_REQUEST_EVERY. Lo normal es que ni haga falta:
   * el servidor avisa por el stream cuando el índice cambia.
   */
  const SCAN_REQUEST_EVERY = 10 * 60 * 1000

  /** Pide un rescan al backend, con límite de frecuencia. */
  const requestScan = async () => {
    const now = Date.now()
    if (now - lastScanRequest < SCAN_REQUEST_EVERY) return
    lastScanRequest = now
    try {
      await api('/api/admin/rescan', { method: 'POST' })
    } catch {
      /* el scan corre en segundo plano: si falla, se reintenta más adelante */
    }
  }

  /** Recarga el timeline desde el principio. */
  const reloadLatest = async () => {
    if (state.loading.value) return
    state.exhausted.value = false
    await loadPage(true)
  }

  /** Varios avisos seguidos = una sola recarga. */
  const scheduleReload = () => {
    if (!watching || reloadTimer !== null) return
    reloadTimer = window.setTimeout(() => {
      reloadTimer = null
      void reloadLatest()
    }, 500)
  }

  /**
   * Pide un rescan (opcional) y recarga el timeline. Se usa al abrir la vista y
   * al recuperar el stream tras un corte, cuando pudieron perderse avisos.
   */
  const syncNow = async (triggerScan = true) => {
    if (state.loading.value) return
    if (triggerScan) await requestScan()
    await reloadLatest()
  }

  /**
   * Arranca la sincronización en vivo: un rescan al abrir (acotado) y el stream
   * de avisos del backend. Ya no hay temporizador ni sondeo de `/api/stats`:
   * sin cambios no hay tráfico.
   */
  const startWatching = () => {
    if (watching) return
    watching = true
    void syncNow(true)
    stopLive = startLiveUpdates({
      path: `${SERVICE_BASE}/api/stream`,
      getToken: () => authStore.accessToken,
      onChange: (event) => {
        if (event.topic !== 'photos') return
        if (event.client === CLIENT_ID) return // ya lo tengo en pantalla
        scheduleReload()
      },
      // Tras un corte pudieron perderse avisos: rescan acotado y recarga.
      onReconnect: () => void syncNow(true)
    })
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') void syncNow(true)
  }

  /** Cierra el stream y el temporizador pendiente (al desmontar la vista). */
  const stopWatching = () => {
    watching = false
    stopLive?.()
    stopLive = null
    if (reloadTimer !== null) {
      window.clearTimeout(reloadTimer)
      reloadTimer = null
    }
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }

  const fetchCalendar = async (): Promise<CalendarYear[]> => {
    const res = await api('/api/timeline/calendar')
    const json = (await res.json()) as { years?: CalendarYear[] }
    return json.years ?? []
  }

  const setArchived = async (id: number, archived: boolean): Promise<void> => {
    await api(`/api/assets/${id}/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived })
    })
    // El aviso de este cambio llega marcado como propio y no recarga nada.
    if (archived) state.photos.value = state.photos.value.filter((p) => p.id !== id)
  }

  /** Todas las fotos de un filtro, aunque no quepan en una respuesta. */
  const fetchAll = async (filter: 'archived' | 'favorites'): Promise<Photo[]> => {
    const limit = 2000
    const all: Photo[] = []
    for (;;) {
      const q = new URLSearchParams({ [filter]: '1', limit: String(limit) })
      const last = all[all.length - 1]
      if (last) {
        q.set('before_taken', String(last.takenAt))
        q.set('before_id', String(last.id))
      }
      const res = await api(`/api/assets?${q.toString()}`)
      const json = (await res.json()) as { assets?: ApiAsset[] }
      const page = (json.assets ?? []).map(toPhoto)
      all.push(...page)
      if (page.length < limit) return all
    }
  }

  const fetchArchived = async (): Promise<Photo[]> => {
    return fetchAll('archived')
  }

  const fetchDuplicates = async (): Promise<{ groups: Photo[][]; pending: number }> => {
    const res = await api('/api/duplicates')
    const json = (await res.json()) as { groups?: ApiAsset[][]; pending?: number }
    return { groups: (json.groups ?? []).map((g) => g.map(toPhoto)), pending: json.pending ?? 0 }
  }

  const days = computed<DayBucket[]>(() => {
    const map = new Map<string, Photo[]>()
    for (const p of state.photos.value) {
      const key = photoDayKey(p)
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(p)
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([key, photos]) => ({ key, date: photoLocalDate(photos[0]), photos }))
  })

  /** Timeline agrupado por mes (para las cabeceras mes/año de Memories). */
  const months = computed(() => {
    const byMonth = new Map<string, DayBucket[]>()
    for (const d of days.value) {
      const key = d.key.slice(0, 7)
      if (!byMonth.has(key)) byMonth.set(key, [])
      byMonth.get(key)!.push(d)
    }
    return Array.from(byMonth.entries())
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([key, list]) => ({
        key,
        label: new Intl.DateTimeFormat(navigator.language || 'en', {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC'
        }).format(list[0].date),
        days: list
      }))
  })

  /**
   * Miniatura del backend (decodifica HEIC/HEIF). Devuelve un blob URL.
   *
   * Deduplica: la misma foto se pide desde el timeline y desde la tira de
   * "hace X años", y antes se lanzaban dos peticiones idénticas. Reintenta una
   * vez: en servidores cargados la primera puede cortarse, y el error se
   * tragaba dejando el hueco vacío hasta que algo forzaba la carga.
   */
  const ensurePreview = (p: ThumbTarget, size = 400): Promise<string> => {
    const key = `${p.id}|${size}`
    if (previews.value[key]) {
      touchPreview(key)
      return Promise.resolve(previews.value[key])
    }
    const pending = inFlight.get(key)
    if (pending) return pending

    const load = async (): Promise<string> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        // La espera del reintento va fuera del hueco: antes se quedaba dentro y
        // bloqueaba una descarga ajena durante 1,2 s.
        if (attempt > 0) await new Promise((r) => setTimeout(r, 1200))
        await acquireThumbSlot()
        try {
          const res = await api(`/api/assets/${p.id}/thumb?w=${size}`)
          const blob = await res.blob()
          if (!blob.size) return ''
          const url = URL.createObjectURL(blob)
          previews.value[key] = url
          previewBytes.set(key, blob.size)
          previewTotal += blob.size
          trimPreviews()
          return url
        } catch {
          /* reintento en la siguiente vuelta */
        } finally {
          releaseThumbSlot()
        }
      }
      return ''
    }

    const promise = load().finally(() => inFlight.delete(key))
    inFlight.set(key, promise)
    return promise
  }

  /** URL firmada de streaming progresivo para un vídeo (Range, mismo origen). */
  const videoUrl = async (p: Photo): Promise<string> => {
    const res = await api(`/api/assets/${p.id}/video-url`, { method: 'POST' })
    const json = (await res.json()) as { url?: string }
    return json.url ?? ''
  }

  /**
   * Original (o vídeo) del backend, como blob URL. Lanza si no se puede traer:
   * devolvía '' y quien llamaba no distinguía "no hay" de "ha fallado", así que
   * la descarga de un original grande no hacía nada y nadie decía por qué
   * (issue #177).
   */
  const ensureOriginal = async (p: Photo): Promise<string> => {
    const key = `o${p.id}`
    if (originals.value[key]) return originals.value[key]
    const res = await api(`/api/assets/${p.id}/original`, undefined, { timeoutMs: 0 })
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    originals.value[key] = url
    // Un original son megas, a veces cientos en un vídeo: se guardan los pocos
    // que el visor puede necesitar al moverse y el resto se revoca (issue #172).
    rememberOriginal(key)
    return url
  }

  const toggleFavorite = async (p: Photo): Promise<void> => {
    const next = !p.favorite
    await api(`/api/assets/${p.id}/favorite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorite: next })
    })
    p.favorite = next
  }

  const fetchGeo = async (): Promise<Photo[]> => {
    const res = await api('/api/geo')
    const json = (await res.json()) as { assets?: ApiAsset[] }
    return (json.assets ?? []).map(toPhoto)
  }

  const fetchOnThisDay = async (days = 3): Promise<Photo[]> => {
    const res = await api(`/api/memories/on-this-day?days=${days}`)
    const json = (await res.json()) as { assets?: ApiAsset[] }
    return (json.assets ?? []).map(toPhoto)
  }

  // --- Álbumes ---
  const fetchAlbums = async (): Promise<Album[]> => {
    const res = await api('/api/albums')
    const json = (await res.json()) as { albums?: Album[] }
    return json.albums ?? []
  }

  const createAlbum = async (name: string): Promise<number> => {
    const res = await api('/api/albums', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    })
    const json = (await res.json()) as { id: number }
    return json.id
  }

  const renameAlbum = async (id: number, name: string): Promise<void> => {
    await api(`/api/albums/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    })
  }

  const deleteAlbum = async (id: number): Promise<void> => {
    await api(`/api/albums/${id}`, { method: 'DELETE' })
  }

  const albumAssets = async (id: number): Promise<Photo[]> => {
    const res = await api(`/api/albums/${id}/assets`)
    const json = (await res.json()) as { assets?: ApiAsset[] }
    return (json.assets ?? []).map(toPhoto)
  }

  const addToAlbum = async (albumId: number, assetIds: number[]): Promise<void> => {
    await api(`/api/albums/${albumId}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetIds })
    })
  }

  const removeFromAlbum = async (albumId: number, assetId: number): Promise<void> => {
    await api(`/api/albums/${albumId}/assets/${assetId}`, { method: 'DELETE' })
  }

  /**
   * Álbumes que contienen un asset. No existe endpoint directo "álbumes de un
   * asset", así que se cruzan /api/albums con /api/albums/{id}/assets. Si el
   * número de álbumes creciera, convendría moverlo a un endpoint del backend.
   */
  /** Álbumes a los que pertenece una foto, en una sola petición. */
  const albumsOfAsset = async (id: number): Promise<Album[]> => {
    try {
      const res = await api(`/api/assets/${id}/albums`)
      const json = (await res.json()) as { albums?: Album[] }
      return json.albums ?? []
    } catch (e) {
      if (!isMissingRoute(e)) throw e
      return albumsOfAssetLegacy(id)
    }
  }

  /**
   * Camino antiguo, para un ocapps anterior a /api/assets/{id}/albums: pide la
   * lista de álbumes y un listado completo POR ÁLBUM para ver si la foto está
   * dentro. Con 30 álbumes son 31 peticiones por foto. Se puede borrar cuando la
   * versión mínima de ocapps garantice el endpoint.
   */
  const albumsOfAssetLegacy = async (id: number): Promise<Album[]> => {
    const albums = await fetchAlbums()
    const memberships = await Promise.all(
      albums.map(async (a) => ({
        album: a,
        has: (await albumAssets(a.id)).some((p) => p.id === id)
      }))
    )
    return memberships.filter((m) => m.has).map((m) => m.album)
  }

  // --- Etiquetas ---
  const fetchTags = async (): Promise<Tag[]> => {
    const res = await api('/api/tags')
    const json = (await res.json()) as { tags?: Tag[] }
    return json.tags ?? []
  }

  const tagAssets = async (tag: string): Promise<Photo[]> => {
    const res = await api(`/api/tags/${encodeURIComponent(tag)}/assets`)
    const json = (await res.json()) as { assets?: ApiAsset[] }
    return (json.assets ?? []).map(toPhoto)
  }

  const assetTags = async (id: number): Promise<string[]> => {
    const res = await api(`/api/assets/${id}/tags`)
    const json = (await res.json()) as { tags?: string[] }
    return json.tags ?? []
  }

  const addTag = async (id: number, tag: string): Promise<void> => {
    await api(`/api/assets/${id}/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag })
    })
  }

  const removeTag = async (id: number, tag: string): Promise<void> => {
    await api(`/api/assets/${id}/tags/${encodeURIComponent(tag)}`, { method: 'DELETE' })
  }

  // --- Carpetas ---
  const fetchFolder = async (path = '', space = ''): Promise<FolderListing> => {
    const q = new URLSearchParams({ path })
    if (space) q.set('space', space)
    const res = await api(`/api/folders?${q.toString()}`)
    const json = (await res.json()) as {
      path?: string
      folders?: FolderEntry[]
      assets?: ApiAsset[]
    }
    return {
      path: json.path ?? '',
      folders: json.folders ?? [],
      assets: (json.assets ?? []).map(toPhoto)
    }
  }

  // --- Espacios (drives de OpenCloud con fotos indexadas) ---
  const fetchSpaces = async (): Promise<Space[]> => {
    const res = await api('/api/spaces')
    const json = (await res.json()) as { spaces?: Space[] }
    return json.spaces ?? []
  }

  /**
   * Filtra el timeline por espacio y lo recarga desde el principio. '' = todos
   * los espacios. El rail (años) no se filtra: es el calendario completo.
   */
  const setSpace = async (id: string): Promise<void> => {
    if (state.space.value === id) return
    state.space.value = id
    state.exhausted.value = false
    await loadPage(true)
  }

  // --- Lugares ---
  const fetchPlaces = async (): Promise<Place[]> => {
    const res = await api('/api/places')
    const json = (await res.json()) as { places?: Place[] }
    return json.places ?? []
  }

  /**
   * Fotos de un lugar. El servidor agrupa por la coordenada redondeada, los
   * mismos 2 decimales que usa /api/places, así que la rejilla y el contador de
   * la tarjeta no pueden discrepar.
   */
  const placeAssets = async (lat: number, lon: number): Promise<Photo[]> => {
    try {
      const res = await api(`/api/places/assets?lat=${lat}&lon=${lon}`)
      const json = (await res.json()) as { assets?: ApiAsset[] }
      return (json.assets ?? []).map(toPhoto)
    } catch (e) {
      if (!isMissingRoute(e)) throw e
      return placeAssetsLegacy(lat, lon)
    }
  }

  /**
   * Camino antiguo, para un ocapps anterior a /api/places/assets: se baja la
   * biblioteca y filtra en el navegador. Pasadas las 2000 fotos la respuesta
   * viene cortada, así que un lugar cuyas fotos caen fuera de esa ventana abre
   * una rejilla incompleta o vacía. Se puede borrar cuando la versión mínima de
   * ocapps garantice el endpoint.
   */
  const placeAssetsLegacy = async (lat: number, lon: number): Promise<Photo[]> => {
    const res = await api(`/api/assets?limit=2000`)
    const json = (await res.json()) as { assets?: ApiAsset[] }
    const all = (json.assets ?? []).map(toPhoto)
    const r = (v: number) => Math.round(v * 100) / 100
    return all.filter(
      (p) => p.lat != null && p.lon != null && r(p.lat) === r(lat) && r(p.lon) === r(lon)
    )
  }

  /** Highlights de "On this day": mismo día -> mismo mes -> más antiguas. */
  const fetchHighlights = async (): Promise<{ scope: string; photos: Photo[] }> => {
    const res = await api('/api/memories/highlights')
    const json = (await res.json()) as { scope?: string; assets?: ApiAsset[] }
    return { scope: json.scope ?? 'oldest', photos: (json.assets ?? []).map(toPhoto) }
  }

  const searchAssets = async (q: string): Promise<Photo[]> => {
    const res = await api(`/api/assets?limit=500&q=${encodeURIComponent(q)}`)
    const json = (await res.json()) as { assets?: ApiAsset[] }
    return (json.assets ?? []).map(toPhoto)
  }

  const fetchFavorites = async (): Promise<Photo[]> => {
    return fetchAll('favorites')
  }

  /**
   * Resuelve un asset a partir del contexto de "Abrir con" de Files.
   * driveAliasAndItem = "personal/Fotos/IMG.jpg"; fileId = id de OpenCloud.
   * Espera `GET /api/assets/resolve?driveAliasAndItem=...&fileId=...` ->
   * `{ asset: <Asset> }` (404 si el fichero no está indexado). Devuelve null
   * solo en ese 404; cualquier otro fallo se propaga (issue #178).
   * El endpoint existe desde hace tiempo en ocapps: lo registra
   * `internal/photos/api/api.go` junto al resto de rutas de assets.
   */
  const resolveFromFiles = async (
    driveAliasAndItem: string,
    fileId?: string
  ): Promise<Photo | null> => {
    const q = new URLSearchParams({ driveAliasAndItem })
    if (fileId) q.set('fileId', fileId)
    try {
      const res = await api(`/api/assets/resolve?${q.toString()}`)
      const json = (await res.json()) as { asset?: ApiAsset }
      return json.asset ? toPhoto(json.asset) : null
    } catch (e) {
      // Un 404 es "no está en la biblioteca". Un 500, un corte de red o el abort
      // por tiempo son "no se ha podido comprobar", y mostrarlos como un 404
      // hacía diagnosticar como borrada una foto que existe (issue #178).
      if (errorMessage(e).endsWith('-> 404')) return null
      throw e
    }
  }

  return {
    photos: state.photos,
    loading: state.loading,
    error: state.error,
    exhausted: state.exhausted,
    startAt: state.startAt,
    space: state.space,
    days,
    months,
    init,
    loadMore,
    jumpTo,
    setSpace,
    fetchSpaces,
    fetchCalendar,
    startWatching,
    stopWatching,
    syncNow,
    rescan,
    ensurePreview,
    ensureOriginal,
    videoUrl,
    toggleFavorite,
    fetchGeo,
    fetchOnThisDay,
    fetchHighlights,
    fetchFavorites,
    resolveFromFiles,
    fetchAlbums,
    createAlbum,
    renameAlbum,
    deleteAlbum,
    albumAssets,
    addToAlbum,
    removeFromAlbum,
    albumsOfAsset,
    fetchPlaces,
    placeAssets,
    fetchTags,
    tagAssets,
    assetTags,
    addTag,
    removeTag,
    fetchFolder,
    fetchSettings,
    saveSettings,
    saveScanRoot,
    setArchived,
    fetchArchived,
    fetchDuplicates,
    searchAssets,
    previews
  }
}
