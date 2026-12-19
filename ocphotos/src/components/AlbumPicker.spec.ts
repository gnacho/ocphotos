import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { Component } from 'vue'
import AlbumPicker from './AlbumPicker.vue'

const library = vi.hoisted(() => ({
  fetchAlbums: vi.fn(),
  createAlbum: vi.fn(),
  addToAlbum: vi.fn()
}))

vi.mock('../composables/usePhotoLibrary', () => ({
  usePhotoLibrary: () => library,
  errorMessage: (e: unknown) => (e as { message?: string } | null)?.message ?? String(e)
}))

vi.mock('vue3-gettext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue3-gettext')>()
  return { ...actual, useGettext: () => ({ $gettext: (message: string) => message }) }
})

function mountPicker(assetId = 7) {
  return mount(AlbumPicker as unknown as Component, {
    props: { assetId },
    global: { mocks: { $gettext: (m: string) => m } }
  })
}

async function flush() {
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  library.fetchAlbums.mockReset().mockResolvedValue([])
  library.createAlbum.mockReset().mockResolvedValue(9)
  library.addToAlbum.mockReset().mockResolvedValue(undefined)
})

describe('AlbumPicker', () => {
  it('lists the available albums with their asset counts', async () => {
    library.fetchAlbums.mockResolvedValue([
      { id: 2, name: 'Summer', count: 12 },
      { id: 5, name: 'Work', count: 0 }
    ])
    const wrapper = mountPicker()
    await flush()

    const items = wrapper.findAll('.ap-item')
    expect(items.map((i) => i.text())).toEqual(['Summer12', 'Work0'])
    expect(wrapper.text()).not.toContain('No albums yet')
  })

  it('shows a note when there are no albums yet', async () => {
    const wrapper = mountPicker()
    await flush()
    expect(wrapper.text()).toContain('No albums yet')
  })

  it('keeps the add button disabled until an album is selected', async () => {
    library.fetchAlbums.mockResolvedValue([{ id: 2, name: 'Summer', count: 1 }])
    const wrapper = mountPicker()
    await flush()

    const add = wrapper.find('.ap-btn-primary')
    expect(add.attributes('disabled')).toBeDefined()

    await wrapper.find('.ap-item').trigger('click')
    expect(wrapper.find('.ap-btn-primary').attributes('disabled')).toBeUndefined()
  })

  it('adds the asset to the selected album and closes', async () => {
    library.fetchAlbums.mockResolvedValue([
      { id: 2, name: 'Summer', count: 1 },
      { id: 3, name: 'Work', count: 4 }
    ])
    const wrapper = mountPicker(7)
    await flush()

    await wrapper.findAll('.ap-item')[1].trigger('click')
    await wrapper.find('.ap-btn-primary').trigger('click')
    await flush()

    expect(library.addToAlbum).toHaveBeenCalledWith(3, [7])
    expect(wrapper.emitted('added')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('creates a trimmed album and adds the asset to it', async () => {
    const wrapper = mountPicker(7)
    await flush()

    await wrapper.find('.ap-input').setValue('  Trip  ')
    await wrapper.find('form').trigger('submit')
    await flush()

    expect(library.createAlbum).toHaveBeenCalledWith('Trip')
    expect(library.addToAlbum).toHaveBeenCalledWith(9, [7])
    expect(wrapper.emitted('added')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('ignores an empty album name', async () => {
    const wrapper = mountPicker()
    await flush()

    await wrapper.find('.ap-input').setValue('   ')
    await wrapper.find('form').trigger('submit')
    await flush()

    expect(library.createAlbum).not.toHaveBeenCalled()
    expect(library.addToAlbum).not.toHaveBeenCalled()
  })

  it('does nothing when add is triggered without a selection', async () => {
    const wrapper = mountPicker()
    await flush()

    await wrapper.find('.ap-btn-primary').trigger('click')
    await flush()

    expect(library.addToAlbum).not.toHaveBeenCalled()
    expect(wrapper.emitted('added')).toBeUndefined()
  })

  it('closes with the close button and with a click on the backdrop', async () => {
    const wrapper = mountPicker()
    await flush()

    await wrapper.find('.ap-x').trigger('click')
    await wrapper.find('.ap-backdrop').trigger('click')
    await flush()

    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('tells a failed album listing apart from having no albums', async () => {
    library.fetchAlbums.mockRejectedValue(new Error('500'))
    const wrapper = mountPicker()
    await flush()

    expect(wrapper.text()).toContain('The albums could not be loaded')
    expect(wrapper.text()).not.toContain('No albums yet')
    expect(wrapper.find('.ap-error').text()).toContain('500')
    expect(wrapper.find('.ap-x').exists()).toBe(true)

    library.fetchAlbums.mockResolvedValue([{ id: 2, name: 'Summer', count: 1 }])
    await wrapper.find('.ap-retry').trigger('click')
    await flush()
    expect(wrapper.findAll('.ap-item')).toHaveLength(1)
    expect(wrapper.find('.ap-error').exists()).toBe(false)
  })

  it('stays open when adding to an album fails', async () => {
    library.fetchAlbums.mockResolvedValue([{ id: 2, name: 'Summer', count: 1 }])
    library.addToAlbum.mockRejectedValue(new Error('409'))
    const wrapper = mountPicker(7)
    await flush()

    await wrapper.find('.ap-item').trigger('click')
    await wrapper.find('.ap-btn-primary').trigger('click')
    await flush()

    expect(wrapper.emitted('added')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.find('.ap-error').text()).toContain('409')
  })

  it('stays open when creating the album fails', async () => {
    library.createAlbum.mockRejectedValue(new Error('500'))
    const wrapper = mountPicker(7)
    await flush()

    await wrapper.find('.ap-input').setValue('Trip')
    await wrapper.find('form').trigger('submit')
    await flush()

    expect(library.addToAlbum).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.find('.ap-error').text()).toContain('500')
    // El nombre sigue escrito: reintentar no obliga a teclearlo otra vez.
    expect((wrapper.find('.ap-input').element as HTMLInputElement).value).toBe('Trip')
  })

  it('is announced as a named dialog and takes the focus', async () => {
    library.fetchAlbums.mockResolvedValue([{ id: 2, name: 'Summer', count: 1 }])
    const wrapper = mount(AlbumPicker as unknown as Component, {
      props: { assetId: 7 },
      attachTo: document.body,
      global: { mocks: { $gettext: (m: string) => m } }
    })
    await flush()

    const modal = wrapper.find('.ap-modal')
    expect(modal.attributes('aria-labelledby')).toBe('ap-title')
    expect(wrapper.find('#ap-title').text()).toBe('Add to album')
    expect(document.activeElement).toBe(modal.element)

    // La selección se transmitía solo por una clase CSS.
    const item = wrapper.find('.ap-item')
    expect(item.attributes('aria-pressed')).toBe('false')
    await item.trigger('click')
    expect(wrapper.find('.ap-item').attributes('aria-pressed')).toBe('true')

    wrapper.unmount()
  })

  it('closes with Escape and keeps Tab inside the dialog', async () => {
    library.fetchAlbums.mockResolvedValue([{ id: 2, name: 'Summer', count: 1 }])
    const wrapper = mount(AlbumPicker as unknown as Component, {
      props: { assetId: 7 },
      attachTo: document.body,
      global: { mocks: { $gettext: (m: string) => m } }
    })
    await flush()

    // Shift+Tab desde el propio diálogo salta al último elemento en vez de salir.
    await wrapper.find('.ap-modal').trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(wrapper.find('.ap-modal').element.contains(document.activeElement)).toBe(true)

    await wrapper.find('.ap-modal').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('close')).toHaveLength(1)

    wrapper.unmount()
  })

  it('does not create a second album when only the add failed', async () => {
    library.createAlbum.mockResolvedValue(9)
    library.addToAlbum.mockRejectedValue(new Error('409'))
    library.fetchAlbums.mockResolvedValue([])
    const wrapper = mountPicker(7)
    await flush()

    await wrapper.find('.ap-input').setValue('Trip')
    await wrapper.find('form').trigger('submit')
    library.fetchAlbums.mockResolvedValue([{ id: 9, name: 'Trip', count: 0 }])
    await flush()

    expect(wrapper.find('.ap-error').text()).toContain('The album was created')
    expect(wrapper.emitted('close')).toBeUndefined()

    // El álbum ya existe y queda seleccionado: "Add" reintenta sobre él en vez
    // de crear otro con el mismo nombre.
    library.addToAlbum.mockResolvedValue(undefined)
    await wrapper.find('.ap-btn-primary').trigger('click')
    await flush()

    expect(library.createAlbum).toHaveBeenCalledTimes(1)
    expect(library.addToAlbum).toHaveBeenLastCalledWith(9, [7])
    expect(wrapper.emitted('added')).toHaveLength(1)
  })
})
