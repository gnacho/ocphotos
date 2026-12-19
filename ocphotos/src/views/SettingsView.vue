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
        <h2 v-text="$gettext('Photos folder')" />
        <p
          class="set-help"
          v-text="
            $gettext(
              'The folder the scan looks into, inside each of your spaces. Leave it empty to use the one configured on the server.'
            )
          "
        />

        <label class="set-label" for="scan-root" v-text="$gettext('Folder')" />
        <input
          id="scan-root"
          v-model="draft"
          class="set-input"
          type="text"
          autocomplete="off"
          spellcheck="false"
          :placeholder="defaultPlaceholder"
          :aria-invalid="formatProblem ? 'true' : 'false'"
          :aria-describedby="formatProblem ? 'scan-root-problem' : 'scan-root-effective'"
          @keyup.enter="save"
        />

        <!-- El formato se comprueba aquí mismo: un "Fotos/../etc" no necesita
             un viaje al servidor para saberse mal, y el 400 del backend llega
             en inglés. El servidor lo rechaza igual, esto es comodidad. -->
        <p
          v-if="formatProblem"
          id="scan-root-problem"
          class="set-problem"
          role="alert"
          v-text="
            $gettext(
              'Use a folder name such as “Fotos” or “Fotos/2026”. Going up with “..” is not allowed.'
            )
          "
        />
        <p v-else id="scan-root-effective" class="set-effective" v-text="effectiveLabel" />

        <div class="set-actions">
          <button
            class="set-primary"
            :disabled="saving || formatProblem || !changed"
            @click="save"
            v-text="saving ? $gettext('Saving…') : $gettext('Save')"
          />
          <button
            v-if="settings.scanRoot !== ''"
            class="set-secondary"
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
            class="set-secondary"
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
import { computed, defineComponent, onMounted, ref } from 'vue'
import { useGettext } from 'vue3-gettext'
import {
  usePhotoLibrary,
  errorMessage,
  invalidScanRootFormat,
  ApiError,
  PhotoSettings
} from '../composables/usePhotoLibrary'

const EMPTY: PhotoSettings = {
  scanRoot: '',
  defaultScanRoot: '',
  effectiveScanRoot: '',
  lastScanAt: null
}

export default defineComponent({
  name: 'SettingsView',
  setup() {
    const { $gettext, interpolate, current } = useGettext()
    const { fetchSettings, saveScanRoot, rescan } = usePhotoLibrary()

    const loading = ref(true)
    const loadError = ref<string | null>(null)
    const saving = ref(false)
    const saveError = ref<string | null>(null)
    const saved = ref(false)
    const rescanning = ref(false)
    const settings = ref<PhotoSettings>({ ...EMPTY })
    const draft = ref('')

    const load = async () => {
      loading.value = true
      loadError.value = null
      try {
        settings.value = await fetchSettings()
        draft.value = settings.value.scanRoot
      } catch (e) {
        loadError.value = errorMessage(e)
      } finally {
        loading.value = false
      }
    }

    const formatProblem = computed(() => invalidScanRootFormat(draft.value))
    const changed = computed(() => draft.value.trim() !== settings.value.scanRoot)

    const defaultPlaceholder = computed(() =>
      settings.value.defaultScanRoot === ''
        ? $gettext('Folder on the server')
        : settings.value.defaultScanRoot
    )

    const effectiveLabel = computed(() => {
      if (settings.value.scanRoot !== '') {
        return interpolate($gettext('Scanning %{folder}'), { folder: settings.value.scanRoot })
      }
      return interpolate($gettext('Scanning %{folder}, set on the server'), {
        folder: settings.value.effectiveScanRoot || '/'
      })
    })

    const savedLabel = computed(() =>
      settings.value.scanRoot === ''
        ? $gettext('Saved. Now using the folder configured on the server.')
        : interpolate($gettext('Saved. Scanning %{folder} from now on.'), {
            folder: settings.value.scanRoot
          })
    )

    const lastScanLabel = computed(() => {
      if (settings.value.lastScanAt === null) {
        return $gettext('No scan has finished yet.')
      }
      const when = new Date(settings.value.lastScanAt * 1000).toLocaleString(current)
      return interpolate($gettext('Last finished scan: %{when}'), { when })
    })

    const apply = async (root: string) => {
      saving.value = true
      saveError.value = null
      saved.value = false
      try {
        settings.value = await saveScanRoot(root)
        draft.value = settings.value.scanRoot
        saved.value = true
      } catch (e) {
        // Traducido por código de estado, no copiando el texto del servidor,
        // que está en inglés. 400 con el formato ya validado arriba solo puede
        // significar que la carpeta no existe.
        if (e instanceof ApiError && e.status === 400) {
          saveError.value = interpolate(
            $gettext('There is no folder called “%{folder}” in any of your spaces.'),
            { folder: root.trim() }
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
      if (formatProblem.value || saving.value) return
      await apply(draft.value.trim())
    }

    const useServerDefault = async () => {
      await apply('')
    }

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
      draft,
      formatProblem,
      changed,
      defaultPlaceholder,
      effectiveLabel,
      lastScanLabel,
      load,
      save,
      useServerDefault,
      rescanNow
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
