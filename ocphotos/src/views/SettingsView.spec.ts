import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import SettingsView from './SettingsView.vue'
import {
  ApiError,
  type PhotoSettings,
  type PhotoSettingsUpdate
} from '../composables/usePhotoLibrary'

const state = vi.hoisted(() => ({
  fetchSettings: vi.fn(),
  saveSettings: vi.fn(),
  rescan: vi.fn()
}))

// The folder picker is the host's: this view asks OpenCloud Web to open it and
// takes the answer. The double stands in for that half so the tests can assert
// WHAT is asked for (which modal, starting where) without a running host.
const host = vi.hoisted(() => ({
  dispatchModal: vi.fn(),
  createFileRouteOptions: vi.fn(),
  personalSpace: undefined as { id: string; name: string } | undefined
}))

vi.mock('@opencloud-eu/web-pkg', () => ({
  useModals: () => ({ dispatchModal: host.dispatchModal }),
  useSpacesStore: () => ({
    // A getter so each mount reads the current value: the view decides whether
    // to offer the button from it, and a test needs to take it away.
    get personalSpace(): { id: string; name: string } | undefined {
      return host.personalSpace
    }
  }),
  createFileRouteOptions: (...args: unknown[]) => {
    host.createFileRouteOptions(...args)
    return { params: { driveAliasAndItem: 'personal/alice' }, query: {} }
  },
  // Identified by name in the assertions: the tests check WHICH modal the view
  // asked for, not what it looks like, so it renders nothing.
  LocationPickerModal: { name: 'LocationPickerModal', render: (): null => null }
}))

vi.mock('../composables/usePhotoLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../composables/usePhotoLibrary')>()
  return {
    ...actual,
    usePhotoLibrary: () => ({
      fetchSettings: state.fetchSettings,
      saveSettings: state.saveSettings,
      rescan: state.rescan
    })
  }
})

vi.mock('vue3-gettext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue3-gettext')>()
  return {
    ...actual,
    useGettext: () => ({
      $gettext: (message: string) => message,
      // The real interpolate substitutes %{name}; the view depends on that, so
      // the double does too instead of swallowing the parameters and hiding a
      // label that forgot to pass them.
      interpolate: (message: string, params: Record<string, unknown>) =>
        message.replace(/%\{(\w+)\}/g, (_, key: string) => String(params[key] ?? `%{${key}}`)),
      current: 'es'
    })
  }
})

const flush = async () => {
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

const settings = (over: Partial<PhotoSettings> = {}): PhotoSettings => ({
  scanRoot: '',
  scanRoots: [],
  defaultScanRoot: 'Fotos',
  effectiveScanRoot: 'Fotos',
  effectiveScanRoots: ['Fotos'],
  ignoredFolders: [],
  lastScanAt: null,
  ...over
})

/** Respuesta del backend tras guardar lo que se le manda. */
const savedSettings = (update: PhotoSettingsUpdate): PhotoSettings => {
  const roots = update.scanRoots ?? []
  return settings({
    scanRoots: roots,
    effectiveScanRoot: roots[0] ?? 'Fotos',
    effectiveScanRoots: roots.length ? roots : ['Fotos'],
    ignoredFolders: update.ignoredFolders ?? []
  })
}

const mountView = async () => {
  // $gettext in the template comes from the global plugin of the host, not
  // from the composable, so it has to be mocked here as well.
  const wrapper = mount(SettingsView, {
    global: { mocks: { $gettext: (message: string) => message } }
  })
  await flush()
  return wrapper
}

describe('SettingsView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    host.personalSpace = { id: 'space-1', name: 'Alice' }
    state.fetchSettings.mockResolvedValue(settings())
    state.saveSettings.mockImplementation((update: PhotoSettingsUpdate) =>
      Promise.resolve(savedSettings(update))
    )
    state.rescan.mockResolvedValue(undefined)
  })

  it('says which folder is being scanned and that it comes from the server', async () => {
    const wrapper = await mountView()
    // An owner shown only the effective folder cannot tell whether they chose
    // it, which is the confusion this screen exists to end.
    expect(wrapper.text()).toContain('Scanning Fotos, set on the server')
    expect(wrapper.find('input#scan-root').attributes('placeholder')).toBe('Fotos')
  })

  it('reports that no scan has finished, instead of showing nothing', async () => {
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('No scan has finished yet.')
  })

  it('shows when the last scan finished', async () => {
    state.fetchSettings.mockResolvedValue(settings({ lastScanAt: 1766000000 }))
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('Last finished scan:')
    // The date is formatted, not printed as a unix timestamp.
    expect(wrapper.text()).not.toContain('1766000000')
  })

  it('adds a folder from the input and saves the list', async () => {
    const wrapper = await mountView()
    await wrapper.find('input#scan-root').setValue('  Camera  ')
    await wrapper.find('.set-add').trigger('click')
    await flush()

    expect(wrapper.findAll('.set-folder-path').map((n) => n.text())).toEqual(['Camera'])
    await wrapper.find('.set-primary').trigger('click')
    await flush()

    // Trimmed before sending: a trailing space is a different folder on the
    // server and nobody types one on purpose.
    expect(state.saveSettings).toHaveBeenCalledWith({
      scanRoots: ['Camera'],
      ignoredFolders: []
    })
    expect(wrapper.text()).toContain('Saved. Scanning Camera from now on.')
    expect(wrapper.text()).toContain('Scanning Camera')
  })

  it('keeps several folders and does not add the same one twice', async () => {
    const wrapper = await mountView()
    for (const name of ['Fotos', 'Familia', 'Fotos']) {
      await wrapper.find('input#scan-root').setValue(name)
      await wrapper.find('.set-add').trigger('click')
    }
    await flush()

    expect(wrapper.findAll('.set-folder-path').map((n) => n.text())).toEqual(['Fotos', 'Familia'])
    await wrapper.find('.set-primary').trigger('click')
    await flush()
    expect(state.saveSettings).toHaveBeenCalledWith({
      scanRoots: ['Fotos', 'Familia'],
      ignoredFolders: []
    })
    expect(wrapper.text()).toContain('Scanning Fotos, Familia')
    expect(wrapper.text()).toContain('Saved. Scanning Fotos, Familia from now on.')
  })

  it('removes a folder from the list', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({
        scanRoots: ['Fotos', 'Familia'],
        effectiveScanRoots: ['Fotos', 'Familia'],
        effectiveScanRoot: 'Fotos'
      })
    )
    const wrapper = await mountView()
    await wrapper.find('.set-remove').trigger('click')
    await wrapper.find('.set-primary').trigger('click')
    await flush()

    expect(state.saveSettings).toHaveBeenCalledWith({
      scanRoots: ['Familia'],
      ignoredFolders: []
    })
  })

  it('refuses to add a folder that climbs out, with its own message', async () => {
    const wrapper = await mountView()
    await wrapper.find('input#scan-root').setValue('Fotos/../etc')

    expect(wrapper.text()).toContain('Going up with “..” is not allowed.')
    expect(wrapper.find('input#scan-root').attributes('aria-invalid')).toBe('true')

    await wrapper.find('.set-add').trigger('click')
    await flush()
    expect(wrapper.findAll('.set-folder-path')).toHaveLength(0)
  })

  it('does not offer to save a folder that has not changed', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({
        scanRoots: ['Camera'],
        effectiveScanRoots: ['Camera'],
        effectiveScanRoot: 'Camera'
      })
    )
    const wrapper = await mountView()
    expect((wrapper.find('.set-primary').element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('input#scan-root').setValue('Otra')
    await wrapper.find('.set-add').trigger('click')
    expect((wrapper.find('.set-primary').element as HTMLButtonElement).disabled).toBe(false)
  })

  it('adds an ignored folder inside a scanned one and saves both lists', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({ scanRoots: ['Fotos'], effectiveScanRoots: ['Fotos'], effectiveScanRoot: 'Fotos' })
    )
    const wrapper = await mountView()
    await wrapper.find('input#ignore-folder').setValue(' Fotos/Tapiz ')
    await wrapper.find('.set-add-ignored').trigger('click')
    await flush()

    expect(wrapper.find('.set-remove-ignored').exists()).toBe(true)
    await wrapper.find('.set-primary').trigger('click')
    await flush()
    expect(state.saveSettings).toHaveBeenCalledWith({
      scanRoots: ['Fotos'],
      ignoredFolders: ['Fotos/Tapiz']
    })
  })

  it('refuses an ignored folder outside the scanned ones', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({ scanRoots: ['Fotos'], effectiveScanRoots: ['Fotos'], effectiveScanRoot: 'Fotos' })
    )
    const wrapper = await mountView()
    await wrapper.find('input#ignore-folder').setValue('Camera/Tapiz')
    await wrapper.find('.set-add-ignored').trigger('click')
    await flush()

    expect(wrapper.text()).toContain(
      'The ignored folder has to be inside one of the scanned folders.'
    )
    expect(wrapper.find('.set-remove-ignored').exists()).toBe(false)
  })

  it('refuses to ignore the whole space', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({ scanRoots: ['Fotos'], effectiveScanRoots: ['Fotos'], effectiveScanRoot: 'Fotos' })
    )
    const wrapper = await mountView()
    await wrapper.find('input#ignore-folder').setValue('/')
    await wrapper.find('.set-add-ignored').trigger('click')
    await flush()

    expect(wrapper.text()).toContain('Going up with “..” is not allowed.')
    expect(wrapper.find('.set-remove-ignored').exists()).toBe(false)
  })

  it('translates a rejected folder instead of printing the English from the server', async () => {
    state.saveSettings.mockRejectedValue(
      new ApiError(
        '/api/settings -> 400: the folder Camera does not exist in any of your spaces',
        400
      )
    )
    const wrapper = await mountView()
    await wrapper.find('input#scan-root').setValue('Camera')
    await wrapper.find('.set-add').trigger('click')
    await wrapper.find('.set-primary').trigger('click')
    await flush()

    expect(wrapper.text()).toContain('There is no folder called “Camera” in any of your spaces.')
    expect(wrapper.text()).not.toContain('does not exist in any of your spaces')
  })

  it('tells a server that could not check apart from a folder that is missing', async () => {
    state.saveSettings.mockRejectedValue(new ApiError('/api/settings -> 503', 503))
    const wrapper = await mountView()
    await wrapper.find('input#scan-root').setValue('Camera')
    await wrapper.find('.set-add').trigger('click')
    await wrapper.find('.set-primary').trigger('click')
    await flush()

    expect(wrapper.text()).toContain('The folder could not be checked right now. Try again.')
    expect(wrapper.text()).not.toContain('There is no folder called')
  })

  it('clears back to the folder on the server', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({
        scanRoots: ['Camera'],
        effectiveScanRoot: 'Camera',
        effectiveScanRoots: ['Camera'],
        ignoredFolders: ['Camera/Tapiz']
      })
    )
    const wrapper = await mountView()
    await wrapper.find('.set-clear').trigger('click')
    await flush()

    expect(state.saveSettings).toHaveBeenCalledWith({ scanRoots: [], ignoredFolders: [] })
    expect(wrapper.text()).toContain('Saved. Now using the folder configured on the server.')
    expect(wrapper.text()).toContain('set on the server')
  })

  it('hides the clear button when there is nothing of your own to clear', async () => {
    const wrapper = await mountView()
    // By its own class, not by being "the secondary button": there are three
    // of those now and counting them tested the layout, not the behaviour.
    expect(wrapper.find('.set-clear').exists()).toBe(false)
  })

  it('shows the clear button when only ignored folders were configured', async () => {
    state.fetchSettings.mockResolvedValue(settings({ ignoredFolders: ['Fotos/Tapiz'] }))
    const wrapper = await mountView()
    expect(wrapper.find('.set-clear').exists()).toBe(true)
  })

  it('refreshes the scan date after asking for a scan', async () => {
    state.fetchSettings
      .mockResolvedValueOnce(settings())
      .mockResolvedValueOnce(settings({ lastScanAt: 1766000000 }))
    const wrapper = await mountView()
    await wrapper.find('.set-rescan').trigger('click')
    await flush()

    expect(state.rescan).toHaveBeenCalled()
    expect(state.fetchSettings).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Last finished scan:')
  })

  it('says the server folder and labels “/” when the deployment has none', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({ defaultScanRoot: '', effectiveScanRoot: '', effectiveScanRoots: [''] })
    )
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('Scanning /, set on the server')
    expect(wrapper.find('input#scan-root').attributes('placeholder')).toBe('Folder on the server')
  })

  it('shows a single saved folder and several saved folders in the status line', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({
        scanRoots: ['Camera'],
        effectiveScanRoots: ['Camera'],
        effectiveScanRoot: 'Camera'
      })
    )
    let wrapper = await mountView()
    expect(wrapper.text()).toContain('Scanning Camera')

    state.fetchSettings.mockResolvedValue(
      settings({
        scanRoots: ['Fotos', 'Familia'],
        effectiveScanRoots: ['Fotos', 'Familia'],
        effectiveScanRoot: 'Fotos'
      })
    )
    wrapper = await mountView()
    expect(wrapper.text()).toContain('Scanning Fotos, Familia')
  })

  it('adds a folder pressing Enter, and does nothing with the field empty', async () => {
    const wrapper = await mountView()
    const input = wrapper.find('input#scan-root')
    await input.trigger('keyup.enter')
    expect(wrapper.findAll('.set-folder-path')).toHaveLength(0)

    await input.setValue('Camera')
    await input.trigger('keyup.enter')
    await flush()
    expect(wrapper.findAll('.set-folder-path').map((n) => n.text())).toEqual(['Camera'])
  })

  it('adds an ignored folder pressing Enter, and ignores an empty one', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({ scanRoots: ['Fotos'], effectiveScanRoots: ['Fotos'], effectiveScanRoot: 'Fotos' })
    )
    const wrapper = await mountView()
    const input = wrapper.find('input#ignore-folder')
    await input.trigger('keyup.enter')
    expect(wrapper.find('.set-remove-ignored').exists()).toBe(false)

    await input.setValue('Fotos/Tapiz')
    await input.trigger('keyup.enter')
    await flush()
    expect(wrapper.findAll('.set-remove-ignored')).toHaveLength(1)
  })

  it('removes an ignored folder and does not add it twice', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({
        scanRoots: ['Fotos'],
        ignoredFolders: ['Fotos/Tapiz', 'Fotos/WhatsApp'],
        effectiveScanRoots: ['Fotos'],
        effectiveScanRoot: 'Fotos'
      })
    )
    const wrapper = await mountView()
    await wrapper.find('input#ignore-folder').setValue('Fotos/Tapiz')
    await wrapper.find('.set-add-ignored').trigger('click')
    expect(wrapper.findAll('.set-remove-ignored')).toHaveLength(2)

    await wrapper.find('.set-remove-ignored').trigger('click')
    await wrapper.find('.set-primary').trigger('click')
    await flush()
    expect(state.saveSettings).toHaveBeenCalledWith({
      scanRoots: ['Fotos'],
      ignoredFolders: ['Fotos/WhatsApp']
    })
  })

  it('does not save while an ignored folder has an error', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({ scanRoots: ['Fotos'], effectiveScanRoots: ['Fotos'], effectiveScanRoot: 'Fotos' })
    )
    const wrapper = await mountView()
    await wrapper.find('input#scan-root').setValue('Familia')
    await wrapper.find('.set-add').trigger('click')
    await wrapper.find('input#ignore-folder').setValue('Camera/Tapiz')
    await wrapper.find('.set-add-ignored').trigger('click')
    await flush()

    await wrapper.find('.set-primary').trigger('click')
    await flush()
    expect(state.saveSettings).not.toHaveBeenCalled()
  })

  it('names the server folder when a clear is rejected with 400', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({ ignoredFolders: ['Fotos/Tapiz'], defaultScanRoot: 'Fotos' })
    )
    state.saveSettings.mockRejectedValue(new ApiError('/api/settings -> 400', 400))
    const wrapper = await mountView()
    await wrapper.find('.set-remove-ignored').trigger('click')
    await wrapper.find('.set-primary').trigger('click')
    await flush()

    expect(wrapper.text()).toContain('There is no folder called “Fotos” in any of your spaces.')
  })

  it('shows an error when the rescan request fails', async () => {
    state.rescan.mockRejectedValueOnce(new Error('boom'))
    const wrapper = await mountView()
    await wrapper.find('.set-rescan').trigger('click')
    await flush()
    expect(wrapper.text()).toContain('boom')
  })

  it('offers a retry when the settings cannot be loaded, instead of a blank screen', async () => {
    state.fetchSettings.mockRejectedValueOnce(new Error('network down'))
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('network down')

    state.fetchSettings.mockResolvedValue(
      settings({
        scanRoots: ['Camera'],
        effectiveScanRoots: ['Camera'],
        effectiveScanRoot: 'Camera'
      })
    )
    await wrapper.find('.set-retry').trigger('click')
    await flush()
    expect(wrapper.find('input#scan-root').exists()).toBe(true)
  })
})

// Returns the callbackFn the view handed to the host, which is where the
// picked folder arrives. Reading it out of the dispatched modal rather than
// stubbing the modal keeps the test tied to the contract the host actually
// calls.
const pickedFolderCallback = (call = 0): ((resources: { path?: string }[]) => void) => {
  const [modal] = host.dispatchModal.mock.calls[call] as [
    { customComponentAttrs: () => { callbackFn: (resources: { path?: string }[]) => void } }
  ]
  return modal.customComponentAttrs().callbackFn
}

describe('SettingsView, choosing folders instead of typing them', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    host.personalSpace = { id: 'space-1', name: 'Alice' }
    state.fetchSettings.mockResolvedValue(settings())
    state.saveSettings.mockImplementation((update: PhotoSettingsUpdate) =>
      Promise.resolve(savedSettings(update))
    )
  })

  it("asks the host for its folder picker, starting at the personal space's root", async () => {
    const wrapper = await mountView()
    await wrapper.find('.set-browse').trigger('click')

    expect(host.dispatchModal).toHaveBeenCalledTimes(1)
    const [modal] = host.dispatchModal.mock.calls[0] as [
      { customComponent: { name: string }; customComponentAttrs: () => Record<string, unknown> }
    ]
    expect(modal.customComponent.name).toBe('LocationPickerModal')
    expect(modal.customComponentAttrs().parentFolderLink).toEqual({
      name: 'files-spaces-generic',
      params: { driveAliasAndItem: 'personal/alice' },
      query: {}
    })
    // Starting anywhere else means the first thing the owner has to do in the
    // picker is navigate out of it.
    expect(host.createFileRouteOptions).toHaveBeenCalledWith(
      { id: 'space-1', name: 'Alice' },
      { path: '/' }
    )
  })

  it('adds the picked folder relative to its space to the list, not to the field', async () => {
    const wrapper = await mountView()
    await wrapper.find('.set-browse').trigger('click')

    pickedFolderCallback()([{ path: '/Fotos/2026' }])
    await flush()

    expect(wrapper.findAll('.set-folder-path').map((n) => n.text())).toEqual(['Fotos/2026'])
    expect((wrapper.find('input#scan-root').element as HTMLInputElement).value).toBe('')
  })

  it('keeps the whole space as the explicit “/” when the root is picked', async () => {
    const wrapper = await mountView()
    await wrapper.find('.set-browse').trigger('click')

    pickedFolderCallback()([{ path: '/' }])
    await flush()

    // "" and "/" are NOT the same in this contract: "" means "use the folder
    // configured on the server" and "/" means "the whole space". Somebody who
    // walked to the root and pressed the button asked for the second one.
    expect(wrapper.findAll('.set-folder-path').map((n) => n.text())).toEqual(['/'])
  })

  it('does not save on its own: the picked folder still goes through Save', async () => {
    const wrapper = await mountView()
    await wrapper.find('.set-browse').trigger('click')
    pickedFolderCallback()([{ path: '/Camera' }])
    await flush()

    // Picking is not committing. The owner gets to look at it first, and the
    // folder takes the same route as a typed one - including the server's 400
    // when it does not exist, which is the only check that knows.
    expect(state.saveSettings).not.toHaveBeenCalled()

    await wrapper.find('.set-primary').trigger('click')
    await flush()
    expect(state.saveSettings).toHaveBeenCalledWith({
      scanRoots: ['Camera'],
      ignoredFolders: []
    })
    expect(wrapper.text()).toContain('Saved. Scanning Camera from now on.')
  })

  it('ignores a pick that brought nothing rather than clearing anything', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({
        scanRoots: ['Camera'],
        effectiveScanRoots: ['Camera'],
        effectiveScanRoot: 'Camera'
      })
    )
    const wrapper = await mountView()
    await wrapper.find('.set-browse').trigger('click')

    pickedFolderCallback()([])
    await flush()

    expect(wrapper.findAll('.set-folder-path').map((n) => n.text())).toEqual(['Camera'])
  })

  it('opens a picker for an ignored folder and validates it against the roots', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({ scanRoots: ['Fotos'], effectiveScanRoots: ['Fotos'], effectiveScanRoot: 'Fotos' })
    )
    const wrapper = await mountView()
    await wrapper.find('.set-browse-ignored').trigger('click')

    const [modal] = host.dispatchModal.mock.calls[0] as [
      { title: string; customComponentAttrs: () => Record<string, unknown> }
    ]
    expect(modal.title).toBe('Choose a folder to ignore')

    pickedFolderCallback()([{ path: '/Fotos/Tapiz' }])
    await flush()
    expect(wrapper.find('.set-remove-ignored').exists()).toBe(true)

    // A folder outside the scanned roots is refused with the local message,
    // not stored and not sent to the server.
    await wrapper.find('.set-browse-ignored').trigger('click')
    pickedFolderCallback(1)([{ path: '/Camera/Tapiz' }])
    await flush()
    expect(wrapper.text()).toContain(
      'The ignored folder has to be inside one of the scanned folders.'
    )
    expect(wrapper.findAll('.set-remove-ignored')).toHaveLength(1)
  })

  it('offers no picker when the host has no personal space, instead of one that fails', async () => {
    host.personalSpace = undefined
    const wrapper = await mountView()

    expect(wrapper.find('.set-browse').exists()).toBe(false)
    expect(wrapper.find('.set-browse-ignored').exists()).toBe(false)
    // And the way that worked before this existed still works.
    expect(wrapper.find('input#scan-root').exists()).toBe(true)
  })
})
