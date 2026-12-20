import { describe, expect, it } from 'vitest'
import { photoDayKey, photoLocalDate } from './photoTime'

// Fija la zona del test para que no dependa de la máquina: la vista es desde
// Madrid (UTC+1 en diciembre), la foto desde Tokio (UTC+9).
process.env.TZ = 'Europe/Madrid'

const TOKYO_OFFSET = 9 * 3600 // segundos: UTC+9

// 2021-12-19 15:30 UTC = 2021-12-20 00:30 en Tokio.
const tokyoMidnight = Date.UTC(2021, 11, 19, 15, 30, 0) / 1000

describe('photoDayKey / photoLocalDate', () => {
  it('groups a Tokyo 00:30 photo on its own day, not the previous one, seen from Madrid', () => {
    const key = photoDayKey({ takenAt: tokyoMidnight, takenOffset: TOKYO_OFFSET })
    expect(key).toBe('2021-12-20')

    const d = photoLocalDate({ takenAt: tokyoMidnight, takenOffset: TOKYO_OFFSET })
    expect(d.getUTCFullYear()).toBe(2021)
    expect(d.getUTCMonth()).toBe(11)
    expect(d.getUTCDate()).toBe(20)
    expect(d.getUTCHours()).toBe(0)
    expect(d.getUTCMinutes()).toBe(30)
  })

  it('treats takenOffset: 0 as UTC+0, not as absent', () => {
    // 2021-12-20 23:30 UTC: en UTC es día 20, en Madrid (+1) sería ya el 21.
    const lateUtc = Date.UTC(2021, 11, 20, 23, 30, 0) / 1000
    expect(photoDayKey({ takenAt: lateUtc, takenOffset: 0 })).toBe('2021-12-20')
  })

  it('keeps today behaviour when there is no takenOffset', () => {
    // Sin offset, el mismo instante sigue el reloj del navegador (Madrid +1): día 21.
    const lateUtc = Date.UTC(2021, 11, 20, 23, 30, 0) / 1000
    expect(photoDayKey({ takenAt: lateUtc })).toBe('2021-12-21')
  })

  it('renders the day header and the details date on the same day', () => {
    const p = { takenAt: tokyoMidnight, takenOffset: TOKYO_OFFSET }
    const d = photoLocalDate(p)
    const header = new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC'
    }).format(d)
    const details = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC'
    }).format(d)
    expect(header).toContain('20 December 2021')
    expect(details).toContain('20 December 2021')
  })

  // El año también sale del reloj de la cámara: lo usan el rail de años, "en
  // este día" y los recuerdos, y en el cruce de año se equivocaban de año
  // entero, no de día.
  it('gives the year the camera saw when the photo crosses new year', () => {
    // 2021-12-31 16:00 UTC = 2022-01-01 01:00 en Tokio.
    const newYearInTokyo = Date.UTC(2021, 11, 31, 16, 0, 0) / 1000
    const p = { takenAt: newYearInTokyo, takenOffset: TOKYO_OFFSET }
    expect(photoLocalDate(p).getUTCFullYear()).toBe(2022)
    expect(photoDayKey(p)).toBe('2022-01-01')
    // Y sin offset sigue siendo el año de quien mira, como hoy.
    expect(photoLocalDate({ takenAt: newYearInTokyo }).getUTCFullYear()).toBe(2021)
  })
})
