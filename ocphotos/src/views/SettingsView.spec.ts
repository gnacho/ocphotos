import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import SettingsView from './SettingsView.vue'
import { ApiError, type PhotoSettings } from '../composables/usePhotoLibrary'

const state = vi.hoisted(() => ({
  fetchSettings: vi.fn(),
  saveScanRoot: vi.fn(),
  rescan: vi.fn()
}))

vi.mock('../composables/usePhotoLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../composables/usePhotoLibrary')>()
  return {
    ...actual,
    usePhotoLibrary: () => ({
      fetchSettings: state.fetchSettings,
      saveScanRoot: state.saveScanRoot,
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
  defaultScanRoot: 'Fotos',
  effectiveScanRoot: 'Fotos',
  lastScanAt: null,
  ...over
})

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
    state.fetchSettings.mockResolvedValue(settings())
    state.saveScanRoot.mockImplementation((root: string) =>
      Promise.resolve(settings({ scanRoot: root, effectiveScanRoot: root === '' ? 'Fotos' : root }))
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

  it('saves the folder and confirms the new one', async () => {
    const wrapper = await mountView()
    await wrapper.find('input#scan-root').setValue('  Camera  ')
    await wrapper.find('.set-primary').trigger('click')
    await flush()

    // Trimmed before sending: a trailing space is a different folder on the
    // server and nobody types one on purpose.
    expect(state.saveScanRoot).toHaveBeenCalledWith('Camera')
    expect(wrapper.text()).toContain('Saved. Scanning Camera from now on.')
    expect(wrapper.text()).toContain('Scanning Camera')
  })

  it('refuses to send a folder that climbs out, with its own message', async () => {
    const wrapper = await mountView()
    await wrapper.find('input#scan-root').setValue('Fotos/../etc')

    expect(wrapper.text()).toContain('Going up with “..” is not allowed.')
    expect(wrapper.find('input#scan-root').attributes('aria-invalid')).toBe('true')
    expect((wrapper.find('.set-primary').element as HTMLButtonElement).disabled).toBe(true)

    await wrapper.find('.set-primary').trigger('click')
    await flush()
    expect(state.saveScanRoot).not.toHaveBeenCalled()
  })

  it('does not offer to save a folder that has not changed', async () => {
    state.fetchSettings.mockResolvedValue(settings({ scanRoot: 'Camera' }))
    const wrapper = await mountView()
    expect((wrapper.find('.set-primary').element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('input#scan-root').setValue('Otra')
    expect((wrapper.find('.set-primary').element as HTMLButtonElement).disabled).toBe(false)
  })

  it('translates a rejected folder instead of printing the English from the server', async () => {
    state.saveScanRoot.mockRejectedValue(
      new ApiError(
        '/api/settings -> 400: the folder Camera does not exist in any of your spaces',
        400
      )
    )
    const wrapper = await mountView()
    await wrapper.find('input#scan-root').setValue('Camera')
    await wrapper.find('.set-primary').trigger('click')
    await flush()

    expect(wrapper.text()).toContain('There is no folder called “Camera” in any of your spaces.')
    expect(wrapper.text()).not.toContain('does not exist in any of your spaces')
  })

  it('tells a server that could not check apart from a folder that is missing', async () => {
    state.saveScanRoot.mockRejectedValue(new ApiError('/api/settings -> 503', 503))
    const wrapper = await mountView()
    await wrapper.find('input#scan-root').setValue('Camera')
    await wrapper.find('.set-primary').trigger('click')
    await flush()

    expect(wrapper.text()).toContain('The folder could not be checked right now. Try again.')
    expect(wrapper.text()).not.toContain('There is no folder called')
  })

  it('clears the folder back to the one on the server', async () => {
    state.fetchSettings.mockResolvedValue(
      settings({ scanRoot: 'Camera', effectiveScanRoot: 'Camera' })
    )
    const wrapper = await mountView()
    await wrapper.find('.set-secondary').trigger('click')
    await flush()

    expect(state.saveScanRoot).toHaveBeenCalledWith('')
    expect(wrapper.text()).toContain('Saved. Now using the folder configured on the server.')
    expect(wrapper.text()).toContain('set on the server')
  })

  it('hides the clear button when there is nothing of your own to clear', async () => {
    const wrapper = await mountView()
    expect(wrapper.find('.set-secondary').text()).toBe('Scan now')
  })

  it('refreshes the scan date after asking for a scan', async () => {
    state.fetchSettings
      .mockResolvedValueOnce(settings())
      .mockResolvedValueOnce(settings({ lastScanAt: 1766000000 }))
    const wrapper = await mountView()
    const buttons = wrapper.findAll('.set-secondary')
    await buttons[buttons.length - 1].trigger('click')
    await flush()

    expect(state.rescan).toHaveBeenCalled()
    expect(state.fetchSettings).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Last finished scan:')
  })

  it('offers a retry when the settings cannot be loaded, instead of a blank screen', async () => {
    state.fetchSettings.mockRejectedValueOnce(new Error('network down'))
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('network down')

    state.fetchSettings.mockResolvedValue(settings({ scanRoot: 'Camera' }))
    await wrapper.find('.set-retry').trigger('click')
    await flush()
    expect(wrapper.find('input#scan-root').exists()).toBe(true)
  })
})
