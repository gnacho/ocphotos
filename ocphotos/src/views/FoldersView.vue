<template>
  <div class="folders-view">
    <div class="folders-toolbar">
      <h1 v-text="$gettext('Folders')" />
      <select
        v-if="spaceOptions.length > 1"
        class="folders-space"
        :aria-label="$gettext('Space')"
        :title="$gettext('Space')"
        :value="space"
        @change="onSpaceChange"
      >
        <option v-for="o in spaceOptions" :key="o.value" :value="o.value" v-text="o.label" />
      </select>
      <nav class="folders-crumbs">
        <button class="folders-crumb" @click="go('')" v-text="rootLabel" />
        <template v-for="(seg, i) in segments" :key="segments.slice(0, i + 1).join('/')">
          <span class="folders-sep">/</span>
          <button
            class="folders-crumb"
            @click="go(segments.slice(0, i + 1).join('/'))"
            v-text="seg"
          />
        </template>
      </nav>
    </div>

    <div v-if="loading" class="folders-note" v-text="$gettext('Loading…')" />

    <div v-else-if="error" class="folders-note folders-error" v-text="error" />

    <div v-else class="folders-scroll">
      <div v-if="folders.length" class="folders-sub">
        <h2 class="folders-subtitle" v-text="$gettext('Subfolders')" />
        <div class="folders-cards">
          <button v-for="f in folders" :key="f.path" class="folders-card" @click="go(f.path)">
            <oc-icon name="folder" size="medium" />
            <span class="folders-card-name" v-text="f.name" />
            <span class="folders-card-count" v-text="String(f.count)" />
          </button>
        </div>
      </div>

      <div v-if="assets.length" class="folders-grid">
        <button v-for="p in assets" :key="p.id" class="folders-photo" @click="openPhoto(p)">
          <photo-thumb :photo="p" :src="thumbSrc(p)" :alt="p.name" @visible="loadThumb" />
          <span v-if="p.isVideo" class="folders-badge">▶</span>
        </button>
      </div>

      <p
        v-if="!folders.length && !assets.length"
        class="folders-note"
        v-text="$gettext('No photos in this folder')"
      />
    </div>

    <viewer-overlay
      v-if="viewerList"
      :photos="viewerList"
      :index="viewerIndex"
      :ensure-preview="ensurePreview"
      :ensure-original="ensureOriginal"
      @close="viewerList = null"
      @navigate="viewerIndex = $event"
    />
  </div>
</template>

<script lang="ts">
import { computed, defineComponent, onMounted, ref } from 'vue'
import { useGettext } from 'vue3-gettext'
import {
  usePhotoLibrary,
  errorMessage,
  FolderEntry,
  Photo,
  Space,
  ThumbTarget
} from '../composables/usePhotoLibrary'
import ViewerOverlay from '../components/ViewerOverlay.vue'
import PhotoThumb from '../components/PhotoThumb.vue'

export default defineComponent({
  name: 'FoldersView',
  components: { ViewerOverlay, PhotoThumb },
  setup() {
    const { fetchFolder, fetchSpaces, ensurePreview, ensureOriginal, previews } = usePhotoLibrary()

    const loading = ref(true)
    const error = ref<string | null>(null)
    const cwd = ref('')
    const folders = ref<FolderEntry[]>([])
    const assets = ref<Photo[]>([])
    const viewerList = ref<Photo[] | null>(null)
    const viewerIndex = ref(0)
    // Espacios con fotos: '' = el personal (raíz de siempre). El selector solo
    // aparece si el usuario tiene más de uno (issue #145).
    const spaces = ref<Space[]>([])
    const space = ref('')
    const { $gettext } = useGettext()
    // '' es el personal para el backend (compatibilidad con el cliente de un solo
    // espacio), así que la opción del espacio personal lleva ese value en vez de
    // su id: antes se pintaban las dos y el personal salía duplicado (issue #181).
    const personalSpace = computed(() => spaces.value.find((s) => s.type === 'personal'))
    const spaceOptions = computed(() =>
      spaces.value.map((s) => ({
        value: s === personalSpace.value ? '' : s.id,
        label: `${s.name} (${s.count})`
      }))
    )
    const rootLabel = computed(() => {
      const found = space.value
        ? spaces.value.find((s) => s.id === space.value)
        : personalSpace.value
      return found ? found.name : $gettext('Personal space')
    })

    const segments = computed(() => cwd.value.split('/').filter(Boolean))
    const thumbSrc = (p: Photo) => previews.value[`${p.id}|400`] ?? ''

    const load = async (path: string) => {
      loading.value = true
      cwd.value = path
      error.value = null
      try {
        const listing = await fetchFolder(path, space.value)
        folders.value = listing.folders
        assets.value = listing.assets
      } catch (e) {
        error.value = errorMessage(e)
      } finally {
        loading.value = false
      }
    }

    const onSpaceChange = (e: Event): void => {
      space.value = (e.target as HTMLSelectElement).value
      void load('')
    }

    const go = (path: string): void => {
      void load(path)
    }

    const openPhoto = (p: Photo) => {
      viewerList.value = assets.value
      viewerIndex.value = assets.value.indexOf(p)
    }

    /** Cada celda pide su miniatura al acercarse a la pantalla (issue #173). */
    const loadThumb = (p: ThumbTarget): void => void ensurePreview(p, 400)

    onMounted(async () => {
      try {
        spaces.value = await fetchSpaces()
      } catch {
        /* sin selector de espacio si el backend no lo sirve */
      }
      // Quien no tiene fotos en su espacio personal arrancaba en una carpeta vacía
      // y, con un solo espacio, sin selector con el que salir de ahí (issue #181).
      if (!personalSpace.value && spaces.value.length > 0) space.value = spaces.value[0].id
      void load('')
    })

    return {
      loading,
      error,
      folders,
      assets,
      segments,
      viewerList,
      viewerIndex,
      thumbSrc,
      go,
      openPhoto,
      loadThumb,
      ensurePreview,
      ensureOriginal,
      spaces,
      space,
      spaceOptions,
      onSpaceChange,
      rootLabel
    }
  }
})
</script>

<style scoped>
.folders-view {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.folders-toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  padding: 8px 16px;
  border-bottom: 1px solid var(--oc-role-outline-variant, #bfc8cc);
}
.folders-toolbar h1 {
  font-size: 1.1rem;
  font-weight: 600;
  margin: 0;
}
.folders-space {
  max-width: 220px;
  padding: 4px 8px;
  font-size: 0.8rem;
  color: var(--oc-role-on-surface, inherit);
  background: var(--oc-role-surface, #fff);
  border: 1px solid var(--oc-role-outline-variant, #bfc8cc);
  border-radius: 6px;
}
.folders-crumbs {
  display: flex;
  align-items: center;
  gap: 2px;
  font-size: 0.85rem;
}
.folders-crumb {
  border: 0;
  background: none;
  cursor: pointer;
  color: var(--oc-role-primary, #00677f);
  padding: 0 2px;
}
.folders-sep {
  color: var(--oc-role-on-surface-variant, #40484c);
}
.folders-note {
  padding: 32px;
  text-align: center;
  color: var(--oc-role-on-surface-variant, #40484c);
}
.folders-error {
  color: var(--oc-role-error, #ba1a1a);
}
.folders-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 12px 16px;
}
.folders-subtitle {
  margin: 0 0 8px;
  font-size: 0.9rem;
  font-weight: 600;
}
.folders-cards {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 16px;
}
.folders-card {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  cursor: pointer;
  border-radius: 10px;
  font-size: 0.9rem;
  border: 1px solid var(--oc-role-outline-variant, #bfc8cc);
  background: var(--oc-role-surface, #fff);
  color: var(--oc-role-on-surface, #191c1d);
}
.folders-card:hover {
  background: var(--oc-role-surface-container, #f6f8fa);
}
.folders-card-count {
  color: var(--oc-role-on-surface-variant, #40484c);
  font-size: 0.8rem;
}
.folders-grid {
  display: grid;
  gap: 3px;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
}
.folders-photo {
  position: relative;
  aspect-ratio: 1;
  padding: 0;
  border: 0;
  cursor: pointer;
  overflow: hidden;
  background: var(--oc-role-surface-container, #f6f8fa);
}
.folders-photo img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.folders-badge {
  position: absolute;
  right: 4px;
  bottom: 4px;
  font-size: 0.7rem;
  color: #fff;
  background: rgba(0, 0, 0, 0.55);
  border-radius: 4px;
  padding: 1px 6px;
}
</style>
