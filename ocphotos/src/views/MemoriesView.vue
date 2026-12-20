<template>
  <div class="memories-view">
    <div class="memories-toolbar">
      <h1 v-text="$gettext('On this day…')" />
    </div>

    <div v-if="loading" class="memories-note" v-text="$gettext('Loading…')" />
    <div v-else-if="error" class="memories-note memories-error" v-text="error" />
    <div
      v-else-if="years.length === 0"
      class="memories-note"
      v-text="$gettext('No memories from previous years today')"
    />

    <div v-else class="memories-scroll">
      <section v-for="[year, list] in years" :key="year" class="memories-year">
        <button class="memories-hero" @click="openViewer(list, 0)">
          <photo-thumb
            :photo="list[0]"
            :src="thumbSrc(list[0], 800)"
            :alt="heroAlt(year)"
            @visible="loadHero"
          />
          <span class="memories-hero-label">
            {{ yearsAgo(currentYear - year) }} · {{ list.length }}
          </span>
        </button>
        <div class="memories-strip">
          <button
            v-for="(p, i) in list.slice(1, 9)"
            :key="p.id"
            class="memories-thumb"
            @click="openViewer(list, i + 1)"
          >
            <photo-thumb :photo="p" :src="thumbSrc(p, 400)" :alt="p.name" @visible="loadThumb" />
          </button>
        </div>
      </section>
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
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { useGettext } from 'vue3-gettext'
import { usePhotoLibrary, errorMessage, Photo, ThumbTarget } from '../composables/usePhotoLibrary'
import ViewerOverlay from '../components/ViewerOverlay.vue'
import PhotoThumb from '../components/PhotoThumb.vue'
import { photoLocalDate } from '../lib/photoTime'

export default defineComponent({
  name: 'MemoriesView',
  components: { ViewerOverlay, PhotoThumb },
  setup() {
    const { $gettext } = useGettext()
    const { fetchOnThisDay, ensurePreview, ensureOriginal, previews } = usePhotoLibrary()
    const yearsAgo = (n: number) => $gettext(n === 1 ? '%{n} year ago' : '%{n} years ago', { n })
    const heroAlt = (year: number) => `${yearsAgo(currentYear.value - year)} (${year})`
    const loading = ref(true)
    const error = ref<string | null>(null)
    const photos = ref<Photo[]>([])
    // Se leía una vez en setup: una pestaña abierta al cruzar el año nuevo
    // mostraba "hace N años" con un año de desfase. Se refresca en cada carga
    // (issue #183).
    const currentYear = ref(new Date().getFullYear())

    const years = computed(() => {
      const map = new Map<number, Photo[]>()
      for (const p of photos.value) {
        const y = photoLocalDate(p).getUTCFullYear()
        if (!map.has(y)) map.set(y, [])
        map.get(y)!.push(p)
      }
      return [...map.entries()].sort(([a], [b]) => b - a)
    })

    const thumbSrc = (p: Photo, size: number) => previews.value[`${p.id}|${size}`] ?? ''

    // El héroe y la tira piden su imagen al acercarse a la pantalla, cada uno en
    // el tamaño con el que se dibuja: antes se precargaban todos los años de
    // golpe, y con muchos aniversarios eso era un 800px por año (issues #173, #174).
    const loadHero = (p: ThumbTarget): void => void ensurePreview(p, 800)
    const loadThumb = (p: ThumbTarget): void => void ensurePreview(p, 400)

    const viewerList = ref<Photo[] | null>(null)
    const viewerIndex = ref(0)
    const openViewer = (list: Photo[], i: number) => {
      viewerList.value = list
      viewerIndex.value = i
    }

    // "Memories" es una pestaña que se queda abierta días. Al volver a ella hay
    // que releer el año: si no, una pestaña abierta antes de fin de año sigue
    // diciendo "hace 2 años" de lo que ya son 3 (issue #183).
    const onVisible = (): void => {
      if (!document.hidden) currentYear.value = new Date().getFullYear()
    }

    onMounted(async () => {
      document.addEventListener('visibilitychange', onVisible)
      try {
        photos.value = await fetchOnThisDay()
      } catch (e) {
        error.value = errorMessage(e)
      } finally {
        loading.value = false
      }
    })

    onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible))

    return {
      loading,
      error,
      years,
      currentYear,
      yearsAgo,
      viewerList,
      viewerIndex,
      openViewer,
      thumbSrc,
      heroAlt,
      loadHero,
      loadThumb,
      ensurePreview,
      ensureOriginal
    }
  }
})
</script>

<style scoped>
.memories-view {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.memories-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 16px;
  border-bottom: 1px solid var(--oc-role-outline-variant, #bfc8cc);
}
.memories-toolbar h1 {
  font-size: 1.1rem;
  font-weight: 600;
  margin: 0;
}
.memories-note {
  padding: 32px;
  text-align: center;
  color: var(--oc-role-on-surface-variant, #40484c);
}
.memories-error {
  color: var(--oc-role-error, #ba1a1a);
}
.memories-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
}
.memories-year {
  margin-bottom: 24px;
}
.memories-hero {
  position: relative;
  display: block;
  width: 100%;
  height: 260px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  overflow: hidden;
  cursor: pointer;
  margin-bottom: 4px;
}
.memories-hero img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.memories-hero-label {
  position: absolute;
  left: 16px;
  bottom: 12px;
  color: #fff;
  font-weight: 600;
  font-size: 1.1rem;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.7);
}
.memories-strip {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
  gap: 3px;
}
.memories-thumb {
  aspect-ratio: 1;
  padding: 0;
  border: 0;
  border-radius: 6px;
  overflow: hidden;
  cursor: pointer;
  background: var(--oc-role-surface-container, #f6f8fa);
}
.memories-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
</style>
