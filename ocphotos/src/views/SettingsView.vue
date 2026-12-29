<template>
  <div class="set-view">
    <div class="set-toolbar">
      <h1 v-text="$gettext('Settings')" />
    </div>

    <div v-if="loading" class="set-note" v-text="$gettext('Loading…')" />
    <div v-else-if="loadError" class="set-note set-error" role="alert">
      <span v-text="loadError" />
      <button class="set-retry" @click="load" v-text="$gettext('Retry')" />
    </div>

    <div v-else class="set-body">
      <section class="set-card">
        <h2 v-text="$gettext('Scan folders')" />
        <p
          class="set-help"
          v-text="
            $gettext(
              'The folders the scan looks into, inside each of your spaces. Leave the list empty to use the one configured on the server.'
            )
          "
        />

        <ul v-if="rootsDraft.length" class="set-folders">
          <li v-for="root in rootsDraft" :key="root" class="set-folder">
            <span class="set-folder-path" v-text="root" />
            <button
              class="set-secondary set-remove"
              type="button"
              :disabled="saving"
              :aria-label="interpolate($gettext('Remove %{folder}'), { folder: root })"
              @click="removeRoot(root)"
              v-text="$gettext('Remove')"
            />
          </li>
        </ul>

        <label class="set-label" for="scan-root" v-text="$gettext('Folder')" />
        <!-- El campo de texto se queda: escribir "Fotos" es más rápido que
             navegar, y el botón no está disponible hasta que el host sabe cuál
             es tu espacio personal (#198). -->
        <div class="set-row">
          <input
            id="scan-root"
            v-model="rootDraft"
            class="set-input"
            type="text"
            autocomplete="off"
            spellcheck="false"
            :placeholder="defaultPlaceholder"
            :aria-invalid="rootProblem ? 'true' : 'false'"
            :aria-describedby="rootProblem ? 'scan-root-problem' : 'scan-root-effective'"
            @keyup.enter="addRoot"
          />
          <button
            class="set-secondary set-add"
            type="button"
            :disabled="saving || rootDraft.trim() === ''"
            @click="addRoot"
            v-text="$gettext('Add')"
          />
          <button
            v-if="canBrowse"
            class="set-secondary set-browse"
            type="button"
            :disabled="saving"
            @click="browseRoot"
            v-text="$gettext('Browse…')"
          />
        </div>

        <!-- El formato se comprueba aquí mismo: un "Fotos/../etc" no necesita
             un viaje al servidor para saberse mal, y el 400 del backend llega
             en inglés. El servidor lo rechaza igual, esto es comodidad. -->
        <p
          v-if="rootProblem"
          id="scan-root-problem"
          class="set-problem"
          role="alert"
          v-text="formatMessage"
        />
        <p v-else id="scan-root-effective" class="set-effective" v-text="effectiveLabel" />

        <h3 class="set-subtitle" v-text="$gettext('Ignored folders')" />
        <p
          class="set-help"
          v-text="$gettext('Subfolders inside the scanned folders that are left out of the scan.')"
        />

        <ul v-if="ignoredDraft.length" class="set-folders">
          <li v-for="folder in ignoredDraft" :key="folder" class="set-folder">
            <span class="set-folder-path" v-text="folder" />
            <button
              class="set-secondary set-remove set-remove-ignored"
              type="button"
              :disabled="saving"
              :aria-label="interpolate($gettext('Remove %{folder}'), { folder })"
              @click="removeIgnored(folder)"
              v-text="$gettext('Remove')"
            />
          </li>
        </ul>

        <label class="set-label" for="ignore-folder" v-text="$gettext('Folder to ignore')" />
        <div class="set-row">
          <input
            id="ignore-folder"
            v-model="ignoredInput"
            class="set-input"
            type="text"
            autocomplete="off"
            spellcheck="false"
            placeholder="Fotos/Tapiz"
            :aria-invalid="ignoredError ? 'true' : 'false'"
            @keyup.enter="addIgnored"
          />
          <button
            class="set-secondary set-add-ignored"
            type="button"
            :disabled="saving || ignoredInput.trim() === ''"
            @click="addIgnored"
            v-text="$gettext('Add')"
          />
          <button
            v-if="canBrowse"
            class="set-secondary set-browse-ignored"
            type="button"
            :disabled="saving"
            @click="browseIgnored"
            v-text="$gettext('Browse…')"
          />
        </div>
        <p v-if="ignoredError" class="set-problem" role="alert" v-text="ignoredError" />

        <div class="set-actions">
          <button
            class="set-primary"
            :disabled="saving || !changed"
            @click="save"
            v-text="saving ? $gettext('Saving…') : $gettext('Save')"
          />
          <!-- set-secondary es el aspecto y set-clear es la identidad. Iban
               juntas hasta que un segundo botón secundario entró en la pantalla
               (#198) y los tests que buscaban "el secundario" pasaron a
               encontrar el de examinar. -->
          <button
            v-if="hasOwnSettings"
            class="set-secondary set-clear"
            :disabled="saving"
            @click="useServerDefault"
            v-text="$gettext('Use the server folder')"
          />
        </div>

        <p v-if="saveError" class="set-problem" role="alert" v-text="saveError" />
        <p v-else-if="saved" class="set-ok" role="status" v-text="savedLabel" />
      </section>

      <section class="set-card">
        <h2 v-text="$gettext('Scanning')" />
        <!-- Sin esto, "he cambiado la carpeta y no pasa nada" no tiene
             respuesta: el servidor guardaba la hora del último escaneo solo en
             memoria y la perdía en cada reinicio. -->
        <p class="set-effective" v-text="lastScanLabel" />
        <div class="set-actions">
          <button
            class="set-secondary set-rescan"
            :disabled="rescanning"
            @click="rescanNow"
            v-text="rescanning ? $gettext('Scanning…') : $gettext('Scan now')"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<script lang="ts">
import { computed, defineComponent, markRaw, onMounted, ref } from 'vue'
import { useGettext } from 'vue3-gettext'
import {
  createFileRouteOptions,
  LocationPickerModal,
  useModals,
  useSpacesStore
} from '@opencloud-eu/web-pkg'
import type { Resource } from '@opencloud-eu/web-client'
import {
  usePhotoLibrary,
  errorMessage,
  invalidScanRootFormat,
  invalidIgnoredFolderFormat,
  folderUnderAnyRoot,
  ApiError,
  PhotoSettings
} from '../composables/usePhotoLibrary'

/**
 * La carpeta que elige el selector sale con la ruta del espacio en el que se
 * navegó ("/Fotos/2026"), pero este ajuste es la carpeta a buscar DENTRO DE
 * CADA espacio, así que lo que se guarda es la ruta sin el ancla: "Fotos/2026".
 *
 * La raíz es el único caso que no se puede dejar tal cual: quitarle la barra
 * daría "", que en este contrato significa "usa la carpeta del servidor" y no
 * "todo el espacio". Son cosas distintas y el usuario acaba de pedir la
 * segunda, así que se conserva el "/" explícito, que es como lo escribe
 * NormaliseScanRoot en el backend.
 */
export const scanRootFromPickedPath = (path: string): string => {
  const trimmed = path.trim().replace(/^\/+|\/+$/g, '')
  return trimmed === '' ? '/' : trimmed
}

const EMPTY: PhotoSettings = {
  scanRoot: '',
  scanRoots: [],
  defaultScanRoot: '',
  effectiveScanRoot: '',
  effectiveScanRoots: [],
  ignoredFolders: [],
  lastScanAt: null
}

const sameList = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index])

export default defineComponent({
  name: 'SettingsView',
  setup() {
    const { $gettext, interpolate, current } = useGettext()
    const { fetchSettings, saveSettings, rescan } = usePhotoLibrary()
    const { dispatchModal } = useModals()
    const spacesStore = useSpacesStore()

    const loading = ref(true)
    const loadError = ref<string | null>(null)
    const saving = ref(false)
    const saveError = ref<string | null>(null)
    const saved = ref(false)
    const rescanning = ref(false)
    const settings = ref<PhotoSettings>({ ...EMPTY })
    const rootDraft = ref('')
    const ignoredInput = ref('')
    const rootsDraft = ref<string[]>([])
    const ignoredDraft = ref<string[]>([])
    const ignoredError = ref<string | null>(null)

    const syncDrafts = () => {
      rootDraft.value = ''
      ignoredInput.value = ''
      rootsDraft.value = [...settings.value.scanRoots]
      ignoredDraft.value = [...settings.value.ignoredFolders]
      ignoredError.value = null
    }

    const load = async () => {
      loading.value = true
      loadError.value = null
      try {
        settings.value = await fetchSettings()
        syncDrafts()
      } catch (e) {
        loadError.value = errorMessage(e)
      } finally {
        loading.value = false
      }
    }

    const rootProblem = computed(() => invalidScanRootFormat(rootDraft.value))
    const formatMessage = computed(() =>
      $gettext(
        'Use a folder name such as “Fotos” or “Fotos/2026”. Going up with “..” is not allowed.'
      )
    )
    const changed = computed(
      () =>
        !sameList(rootsDraft.value, settings.value.scanRoots) ||
        !sameList(ignoredDraft.value, settings.value.ignoredFolders)
    )
    const hasOwnSettings = computed(
      () =>
        settings.value.scanRoots.length > 0 ||
        settings.value.scanRoot !== '' ||
        settings.value.ignoredFolders.length > 0
    )

    const defaultPlaceholder = computed(() =>
      settings.value.defaultScanRoot === ''
        ? $gettext('Folder on the server')
        : settings.value.defaultScanRoot
    )

    // Lo que se recorre son las raíces guardadas; mientras se edita, las
    // ignoradas se validan contra las que quedarían si se guardara ya.
    const effectiveDraftRoots = computed(() =>
      rootsDraft.value.length > 0 ? rootsDraft.value : settings.value.effectiveScanRoots
    )

    const effectiveLabel = computed(() => {
      if (settings.value.scanRoots.length > 1) {
        return interpolate($gettext('Scanning %{folders}'), {
          folders: settings.value.scanRoots.join(', ')
        })
      }
      if (settings.value.scanRoots.length === 1) {
        return interpolate($gettext('Scanning %{folder}'), {
          folder: settings.value.scanRoots[0]
        })
      }
      return interpolate($gettext('Scanning %{folder}, set on the server'), {
        folder: settings.value.effectiveScanRoot || '/'
      })
    })

    const savedLabel = computed(() => {
      if (settings.value.scanRoots.length > 1) {
        return interpolate($gettext('Saved. Scanning %{folders} from now on.'), {
          folders: settings.value.scanRoots.join(', ')
        })
      }
      if (settings.value.scanRoots.length === 1) {
        return interpolate($gettext('Saved. Scanning %{folder} from now on.'), {
          folder: settings.value.scanRoots[0]
        })
      }
      return $gettext('Saved. Now using the folder configured on the server.')
    })

    const lastScanLabel = computed(() => {
      if (settings.value.lastScanAt === null) {
        return $gettext('No scan has finished yet.')
      }
      const when = new Date(settings.value.lastScanAt * 1000).toLocaleString(current)
      return interpolate($gettext('Last finished scan: %{when}'), { when })
    })

    const addRootPath = (raw: string) => {
      const clean = raw.trim().replace(/^\/+|\/+$/g, '') || '/'
      if (!rootsDraft.value.includes(clean)) rootsDraft.value.push(clean)
      saved.value = false
    }

    const addRoot = () => {
      if (rootProblem.value) return
      const clean = rootDraft.value.trim()
      if (clean === '') return
      addRootPath(clean)
      rootDraft.value = ''
    }

    const removeRoot = (root: string) => {
      rootsDraft.value = rootsDraft.value.filter((value) => value !== root)
      // Una raíz quitada puede dejar ignoradas fuera de las escaneadas.
      ignoredError.value = null
      saved.value = false
    }

    const addIgnoredPath = (raw: string) => {
      const clean = raw.trim().replace(/^\/+|\/+$/g, '')
      ignoredError.value = null
      if (invalidIgnoredFolderFormat(clean)) {
        ignoredError.value = $gettext(
          'Use a folder name such as “Fotos” or “Fotos/2026”. Going up with “..” is not allowed.'
        )
        return
      }
      if (!folderUnderAnyRoot(clean, effectiveDraftRoots.value)) {
        ignoredError.value = $gettext(
          'The ignored folder has to be inside one of the scanned folders.'
        )
        return
      }
      if (!ignoredDraft.value.includes(clean)) ignoredDraft.value.push(clean)
      ignoredInput.value = ''
      saved.value = false
    }

    const addIgnored = () => {
      if (ignoredInput.value.trim() === '') return
      addIgnoredPath(ignoredInput.value)
    }

    const removeIgnored = (folder: string) => {
      ignoredDraft.value = ignoredDraft.value.filter((value) => value !== folder)
      ignoredError.value = null
      saved.value = false
    }

    const apply = async (update: { scanRoots?: string[]; ignoredFolders?: string[] }) => {
      saving.value = true
      saveError.value = null
      saved.value = false
      try {
        settings.value = await saveSettings(update)
        syncDrafts()
        saved.value = true
      } catch (e) {
        // Traducido por código de estado, no copiando el texto del servidor,
        // que está en inglés. 400 con el formato ya validado arriba solo puede
        // significar que la carpeta no existe.
        if (e instanceof ApiError && e.status === 400) {
          const folder =
            rootsDraft.value[0] ?? rootDraft.value.trim() ?? settings.value.defaultScanRoot
          saveError.value = interpolate(
            $gettext('There is no folder called “%{folder}” in any of your spaces.'),
            { folder }
          )
        } else if (e instanceof ApiError && e.status === 503) {
          saveError.value = $gettext('The folder could not be checked right now. Try again.')
        } else {
          saveError.value = errorMessage(e)
        }
      } finally {
        saving.value = false
      }
    }

    const save = async () => {
      if (saving.value) return
      if (ignoredError.value) return
      await apply({
        scanRoots: [...rootsDraft.value],
        ignoredFolders: [...ignoredDraft.value]
      })
    }

    const useServerDefault = async () => {
      await apply({ scanRoots: [], ignoredFolders: [] })
    }

    // El selector arranca en el espacio personal porque es donde está la
    // carpeta de fotos de casi todo el mundo, pero dentro se puede navegar a
    // cualquier espacio: de lo elegido solo se usa la ruta, nunca el espacio.
    // Si el host todavía no tiene espacio personal, el botón no aparece en vez
    // de aparecer y fallar al pulsarlo.
    const canBrowse = computed(() => spacesStore.personalSpace !== undefined)

    const openPicker = (title: string, onPicked: (path: string) => void) => {
      const space = spacesStore.personalSpace
      if (space === undefined) return
      const { params, query } = createFileRouteOptions(space, { path: '/' })

      dispatchModal({
        elementClass: 'location-picker-modal',
        title,
        customComponent: markRaw(LocationPickerModal),
        hideActions: true,
        customComponentAttrs: () => ({
          submitButtonTitle: $gettext('Use this folder'),
          parentFolderLink: { name: 'files-spaces-generic', params, query },
          callbackFn: (resources: Resource[]) => {
            const picked = resources?.[0]
            if (picked === undefined) return
            // Rellena la lista en vez de guardar: lo elegido sigue pasando por
            // el botón de guardar y el mismo 400 del servidor que una escrita
            // a mano, que es la única comprobación que sabe si existe.
            onPicked(scanRootFromPickedPath(picked.path ?? ''))
          }
        }),
        focusTrapInitial: false
      })
    }

    const browseRoot = () => openPicker($gettext('Choose the photos folder'), addRootPath)

    const browseIgnored = () =>
      openPicker($gettext('Choose a folder to ignore'), (path) => addIgnoredPath(path))

    const rescanNow = async () => {
      rescanning.value = true
      try {
        await rescan()
        // El escaneo corre en segundo plano: lo que se refresca aquí es la
        // fecha, que es lo único que esta pantalla puede afirmar.
        settings.value = await fetchSettings()
      } catch (e) {
        saveError.value = errorMessage(e)
      } finally {
        rescanning.value = false
      }
    }

    onMounted(load)

    return {
      loading,
      loadError,
      saving,
      saveError,
      saved,
      savedLabel,
      rescanning,
      settings,
      rootDraft,
      ignoredInput,
      rootsDraft,
      ignoredDraft,
      ignoredError,
      rootProblem,
      formatMessage,
      changed,
      hasOwnSettings,
      defaultPlaceholder,
      effectiveLabel,
      lastScanLabel,
      load,
      addRoot,
      removeRoot,
      addIgnored,
      removeIgnored,
      save,
      useServerDefault,
      rescanNow,
      canBrowse,
      browseRoot,
      browseIgnored,
      interpolate
    }
  }
})
</script>

<style scoped>
.set-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
.set-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px 0;
}
.set-note {
  padding: 16px;
  color: var(--oc-role-on-surface-variant, #57606a);
}
.set-error {
  color: var(--oc-role-error, #b42318);
}
.set-retry {
  margin-left: 8px;
  cursor: pointer;
}
.set-body {
  flex: 1;
  overflow-y: auto;
  padding: 12px 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 640px;
}
.set-card {
  border: 1px solid var(--oc-role-outline-variant, #d0d7de);
  border-radius: 8px;
  padding: 16px;
  background: var(--oc-role-surface-container, #f6f8fa);
}
.set-card h2 {
  margin: 0 0 4px;
  font-size: 1rem;
}
.set-subtitle {
  margin: 16px 0 4px;
  font-size: 0.95rem;
}
.set-help {
  margin: 0 0 12px;
  color: var(--oc-role-on-surface-variant, #57606a);
  font-size: 0.9rem;
}
.set-label {
  display: block;
  margin-bottom: 4px;
  font-size: 0.85rem;
}
.set-input {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--oc-role-outline, #8c959f);
  border-radius: 6px;
  background: var(--oc-role-surface, #fff);
  color: inherit;
}
.set-input[aria-invalid='true'] {
  border-color: var(--oc-role-error, #b42318);
}
/* El campo manda y los botones ocupan lo suyo: en un móvil el nombre de la
   carpeta sigue siendo lo que hay que poder leer. */
.set-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.set-browse,
.set-add,
.set-remove {
  flex: 0 0 auto;
  white-space: nowrap;
}
.set-folders {
  list-style: none;
  margin: 0 0 12px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.set-folder {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--oc-role-outline-variant, #d0d7de);
  border-radius: 6px;
  background: var(--oc-role-surface, #fff);
}
.set-folder-path {
  overflow-wrap: anywhere;
}
.set-effective,
.set-problem,
.set-ok {
  margin: 8px 0 0;
  font-size: 0.85rem;
}
.set-effective {
  color: var(--oc-role-on-surface-variant, #57606a);
}
.set-problem {
  color: var(--oc-role-error, #b42318);
}
.set-ok {
  color: var(--oc-role-success, #1a7f37);
}
.set-actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
.set-primary,
.set-secondary {
  padding: 8px 14px;
  border-radius: 6px;
  cursor: pointer;
  border: 1px solid var(--oc-role-outline, #8c959f);
  background: var(--oc-role-surface, #fff);
  color: inherit;
}
.set-primary {
  border-color: transparent;
  background: var(--oc-role-secondary, #0969da);
  color: var(--oc-role-on-secondary, #fff);
}
.set-primary:disabled,
.set-secondary:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
