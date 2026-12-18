import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import PhotoThumb from './PhotoThumb.vue'

// Observer manual: pisa el doble automático de test-setup.ts para controlar el
// momento exacto en el que la celda entra en pantalla.
class ManualObserver {
  static instances: ManualObserver[] = []
  callback: (entries: { isIntersecting: boolean; target: Element }[]) => void
  options: IntersectionObserverInit
  observed: Element[] = []
  disconnected = 0

  constructor(callback: ManualObserver['callback'], options: IntersectionObserverInit = {}) {
    this.callback = callback
    this.options = options
    ManualObserver.instances.push(this)
  }

  observe(target: Element) {
    this.observed.push(target)
  }

  unobserve() {}

  disconnect() {
    this.disconnected += 1
  }

  enter(isIntersecting = true) {
    this.callback(this.observed.map((target) => ({ isIntersecting, target })))
  }
}

const BLANK = /^data:image\/gif;base64,/

const photo = (id: number) => ({ id })

beforeEach(() => {
  ManualObserver.instances = []
  vi.stubGlobal('IntersectionObserver', ManualObserver)
})

const observer = () => ManualObserver.instances[0]

describe('PhotoThumb', () => {
  it('asks for nothing until the cell reaches the viewport', async () => {
    const wrapper = mount(PhotoThumb, { props: { photo: photo(7), alt: 'a.jpg' } })
    await nextTick()

    expect(wrapper.emitted('visible')).toBeUndefined()
    expect(wrapper.attributes('src')).toMatch(BLANK)
    expect(wrapper.attributes('data-loaded')).toBe('false')
    expect(wrapper.attributes('alt')).toBe('a.jpg')

    observer().enter()
    expect(wrapper.emitted('visible')).toEqual([[photo(7)]])
  })

  it('observes its own image with a preload margin', async () => {
    const wrapper = mount(PhotoThumb, { props: { photo: photo(7), rootMargin: '250px' } })
    await nextTick()

    expect(observer().observed).toEqual([wrapper.element])
    expect(observer().options.rootMargin).toBe('250px')
  })

  it('does not ask again once it has a source', async () => {
    const wrapper = mount(PhotoThumb, { props: { photo: photo(7), src: 'blob:7' } })
    await nextTick()
    observer().enter()
    observer().enter()

    expect(wrapper.emitted('visible')).toBeUndefined()
    expect(wrapper.attributes('src')).toBe('blob:7')
    expect(wrapper.attributes('data-loaded')).toBe('true')
  })

  // El presupuesto de memoria puede revocar una miniatura que sigue a la vista.
  it('asks again when its source is revoked, and at most three times', async () => {
    const wrapper = mount(PhotoThumb, { props: { photo: photo(7) } })
    await nextTick()
    observer().enter()

    for (let i = 0; i < 5; i++) {
      await wrapper.setProps({ src: `blob:${i}` })
      await wrapper.setProps({ src: '' })
    }

    expect(wrapper.emitted('visible')).toHaveLength(3)
  })

  it('starts over when the cell is reused for another photo', async () => {
    const wrapper = mount(PhotoThumb, { props: { photo: photo(7) } })
    await nextTick()
    observer().enter()
    expect(wrapper.emitted('visible')).toEqual([[photo(7)]])

    await wrapper.setProps({ photo: photo(9) })
    expect(wrapper.emitted('visible')).toEqual([[photo(7)], [photo(9)]])
  })

  it('stops observing when it is unmounted', async () => {
    const wrapper = mount(PhotoThumb, { props: { photo: photo(7) } })
    await nextTick()

    wrapper.unmount()
    expect(observer().disconnected).toBe(1)
  })

  it('loads straight away when the browser has no IntersectionObserver', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const wrapper = mount(PhotoThumb, { props: { photo: photo(7) } })
    await nextTick()

    expect(wrapper.emitted('visible')).toEqual([[photo(7)]])
  })

  it('dims the cell when the image itself fails to decode', async () => {
    const wrapper = mount(PhotoThumb, { props: { photo: photo(7), src: 'blob:7' } })
    await nextTick()

    await wrapper.trigger('error')
    expect((wrapper.element as HTMLImageElement).style.opacity).toBe('0.15')
  })
})
