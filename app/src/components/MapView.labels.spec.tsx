import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, waitFor, cleanup } from '@testing-library/react'
import type { PhotoAsset } from '@/lib/types'

const h = vi.hoisted(() => ({ store: {} as Record<string, unknown> }))

vi.mock('@/hooks/useStore', () => ({ useStore: () => h.store }))

// Aquí se usa Leaflet de verdad: lo que se comprueba es lo que acaba en el DOM.
import MapView from './MapView'

afterEach(cleanup)

async function tooltipFor(over: Partial<PhotoAsset>) {
  const asset: PhotoAsset = {
    id: 'a',
    path: '/Fotos/a.jpg',
    filename: 'a.jpg',
    takenAt: new Date('2024-06-15T10:00:00Z'),
    width: 1600,
    height: 1200,
    thumbUrl: '/thumb/a',
    fullUrl: '/full/a',
    isVideo: false,
    personIds: [],
    favorite: false,
    lat: 40,
    lon: 0,
    ...over,
  }
  h.store = { filteredAssets: [asset], openViewer: vi.fn(), mode: 'demo', serviceToken: '' }
  const { container } = render(<MapView />)
  await waitFor(() => expect(container.querySelector('.leaflet-marker-icon')).toBeTruthy())
  const marker = container.querySelector('.leaflet-marker-icon')!
  marker.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
  await waitFor(() => expect(container.querySelector('.leaflet-tooltip')).toBeTruthy())
  return { marker, tooltip: container.querySelector('.leaflet-tooltip')! }
}

describe('etiquetas del mapa', () => {
  it('muestra el nombre del fichero como texto', async () => {
    const { tooltip } = await tooltipFor({ filename: 'a <b>1</b> & 2.jpg' })
    expect(tooltip.textContent).toBe('a <b>1</b> & 2.jpg')
    expect(tooltip.querySelector('b')).toBeNull()
  })

  it('muestra el lugar como texto', async () => {
    const { tooltip } = await tooltipFor({ place: '<i>Vigo</i>' })
    expect(tooltip.textContent).toBe('<i>Vigo</i>')
  })

  it('usa la dirección de la miniatura tal cual', async () => {
    const { marker } = await tooltipFor({ thumbUrl: '/thumb/a"b' })
    expect(marker.querySelector('img')!.getAttribute('src')).toBe('/thumb/a"b')
  })
})
