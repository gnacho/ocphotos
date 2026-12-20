/**
 * Instante de una foto (segundos epoch) con el offset UTC que grabó su cámara.
 *
 * `takenOffset` viaja en el JSON del backend como segundos (Tokio = 32400) y se
 * omite cuando el EXIF no traía ninguno; en ese caso queda `undefined`. Ojo:
 * `takenOffset: 0` es un valor legítimo (UTC+0) y no se puede colapsar con la
 * ausencia (no vale un `||`).
 */
export interface PhotoTimestamp {
  takenAt: number
  takenOffset?: number
}

/**
 * Reloj de pared que vio el fotógrafo, como `Date` cuyos campos UTC son ese
 * reloj.
 *
 * Un offset en segundos no es una zona IANA y no hay un `timeZone` fiable para
 * "+09:00", así que en vez de formatear con `timeZone` se desplaza el instante
 * por el offset y se lee en UTC (`getUTC*` / `timeZone: 'UTC'`): eso reconstruye
 * exactamente la fecha y hora que la cámara puso en el EXIF, sin depender de la
 * zona de quien mira.
 *
 * Sin `takenOffset` no hay forma de saber la zona del fotógrafo, así que se
 * conserva el comportamiento de siempre: se desplaza el instante por el offset
 * de la zona del navegador en ese momento (el mismo que aplica
 * `new Date(takenAt * 1000)` formateado en local) y se lee igualmente en UTC,
 * produciendo el mismo día que hoy.
 */
export const photoLocalDate = (p: PhotoTimestamp): Date => {
  const offset = p.takenOffset ?? -new Date(p.takenAt * 1000).getTimezoneOffset() * 60
  return new Date((p.takenAt + offset) * 1000)
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Clave `yyyy-mm-dd` del día que vio el fotógrafo, para agrupar el timeline. */
export const photoDayKey = (p: PhotoTimestamp): string => {
  const d = photoLocalDate(p)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}
