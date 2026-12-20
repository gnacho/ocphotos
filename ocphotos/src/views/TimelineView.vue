<template>
  <div class="photos-view">
    <div class="photos-toolbar">
      <h1 class="photos-title" v-text="$gettext('Photos')" />
      <span v-if="loading" class="photos-progress" v-text="$gettext('Loading…')" />
      <span v-else class="photos-count" v-text="countLabel" />
      <select
        v-if="spaces.length > 1"
        class="photos-space"
        :aria-label="$gettext('Space')"
        :title="$gettext('Space')"
        :value="space"
        @change="onSpaceChange"
      >
        <option value="" v-text="$gettext('All spaces')" />
        <option v-for="s in spaces" :key="s.id" :value="s.id" v-text="`${s.name} (${s.count})`" />
      </select>
      <oc-button appearance="raw" :aria-label="$gettext('Rescan')" @click="rescan">
        <oc-icon name="refresh" size="small" />
      </oc-button>
    </div>

    <!--
      El error va como aviso encima de la rejilla, no en su lugar: una caída
      breve de red o un servidor reiniciándose recargan el timeline, y antes eso
      se llevaba por delante miles de fotos ya cargadas (issue #176).
    -->
    <div v-if="error" class="photos-error" role="alert">
      <span class="photos-error-text" v-text="error" />
      <oc-button appearance="raw" @click="retry">{{ $gettext('Retry') }}</oc-button>
    </div>

    <div v-if="!error && !loading && photos.length === 0" class="photos-empty">
      <p v-text="$gettext('No photos yet')" />
    </div>

    <div v-if="photos.length" class="photos-body">
      <div ref="scrollEl" class="photos-scroll">
        <!-- On this day: "hace X años" (como Memories); si no hay de hoy, highlights -->
        <div v-if="onThisDay.length" class="otd-block">
          <h2 class="otd-title" v-text="otdTitle" />
          <div class="otd">
            <button
              v-for="y in onThisDay"
              :key="y.year"
              class="otd-card"
              @click="jumpToPhoto(y.photo)"
            >
              <photo-thumb
                :photo="y.photo"
                :src="thumbSrc(y.photo)"
                :alt="y.label"
                @visible="loadThumb"
              />
              <span class="otd-label" v-text="y.label" />
            </button>
          </div>
        </div>

        <section v-for="m in months" :key="m.key" class="photos-month">
          <h2 class="photos-month-header">{{ m.label }}</h2>
          <section v-for="day in m.days" :key="day.key" class="photos-day">
            <h3 class="photos-day-header">
              {{ formatDay(day.date) }} <span>{{ day.photos.length }}</span>
            </h3>
            <div class="photos-rows">
              <div v-for="(row, ri) in dayRows(day.photos)" :key="ri" class="photos-row">
                <!-- "Add to album" era un <span role="button"> DENTRO del botón de
                     la celda: HTML inválido, sin tabindex y sin teclado, así que
                     solo existía para el ratón. Ahora son dos botones hermanos
                     dentro de la celda (issue #182). -->
                <div
                  v-for="it in row"
                  :key="it.photo.id"
                  class="photos-cell"
                  :style="{ width: it.width + 'px', height: it.height + 'px' }"
                >
                  <button class="photos-item" @click="openViewer(day.photos, it.photo)">
                    <photo-thumb
                      :photo="it.photo"
                      :src="thumbSrc(it.photo)"
                      :alt="it.photo.name"
                      @visible="loadThumb"
                    />
                  </button>
                  <span v-if="it.photo.isVideo" class="photos-video-badge">▶</span>
                  <button
                    class="photos-add"
                    :title="$gettext('Add to album')"
                    :aria-label="$gettext('Add to album')"
                    @click="albumFor = it.photo"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>
          </section>
        </section>
        <div ref="sentinel" class="photos-sentinel" />
      </div>

      <!-- Rewind: años + meses -->
      <aside v-if="photos.length || railYears.length" class="rewind">
        <button
          class="rewind-item rewind-now"
          :class="{ active: startAt === null }"
          :title="$gettext('Now')"
          @click="jumpTo(null)"
        >
          •
        </button>
        <template v-for="y in railYears" :key="y.year">
          <button
            class="rewind-item"
            :class="{ active: openYear === y.year || topYear === y.year }"
            :title="$gettext('%{n} items', { n: y.count })"
            @click="toggleYear(y.year)"
          >
            {{ y.year }}
          </button>
          <template v-if="openYear === y.year">
            <button
              v-for="mo in y.months"
              :key="mo.month"
              class="rewind-month"
              :title="$gettext('%{n} items', { n: mo.count })"
              @click="jumpToMonth(y.year, mo.month)"
            >
              {{ monthName(mo.month) }}
            </button>
          </template>
        </template>
      </aside>
    </div>

    <album-picker v-if="albumFor" :asset-id="albumFor.id" @close="albumFor = null" />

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
import {
  usePhotoLibrary,
  Photo,
  CalendarYear,
  Space,
  ThumbTarget
} from '../composables/usePhotoLibrary'
import ViewerOverlay from '../components/ViewerOverlay.vue'
import AlbumPicker from '../components/AlbumPicker.vue'
import PhotoThumb from '../components/PhotoThumb.vue'
import { photoLocalDate } from '../lib/photoTime'

const TARGET_H = 200
const GAP = 3

interface RowItem {
  photo: Photo
  width: number
  height: number
}

const aspect = (p: Photo) => (p.width && p.height ? p.width / p.height : 1)

export default defineComponent({
  name: 'TimelineView',
  components: { ViewerOverlay, AlbumPicker, PhotoThumb },
  setup() {
    const { $gettext } = useGettext()
    const {
      photos,
      loading,
      error,
      months,
      exhausted,
      startAt,
      space,
      init,
      loadMore,
      jumpTo,
      fetchCalendar,
      fetchHighlights,
      rescan,
      previews,
      ensurePreview,
      ensureOriginal,
      startWatching,
      stopWatching,
      fetchSpaces,
      setSpace,
      syncNow
    } = usePhotoLibrary()

    /** Reintento del aviso de error: recarga sin pedir un rescan al servidor. */
    const retry = (): void => void syncNow(false)

    // Espacios con fotos del usuario (personal, proyectos y compartidos). El
    // selector solo aparece si hay más de uno: con un único espacio sobra.
    const spaces = ref<Space[]>([])
    const onSpaceChange = (e: Event): void => {
      void setSpace((e.target as HTMLSelectElement).value)
    }

    const sentinel = ref<HTMLElement | null>(null)
    const scrollEl = ref<HTMLElement | null>(null)
    const containerW = ref(0)
    const years = ref<CalendarYear[]>([])
    /**
     * Años del rail. Prefiere el calendario completo del API; si esa llamada
     * falla o tarda, se deriva de las fotos ya cargadas para que la línea
     * temporal no desaparezca sin explicación.
     */
    const railYears = computed<CalendarYear[]>(() => {
      if (years.value.length) return years.value
      const byYear = new Map<number, Map<number, number>>()
      for (const p of photos.value) {
        const d = photoLocalDate(p)
        const y = d.getUTCFullYear()
        const m = d.getUTCMonth() + 1
        if (!byYear.has(y)) byYear.set(y, new Map())
        const months = byYear.get(y)!
        months.set(m, (months.get(m) ?? 0) + 1)
      }
      return [...byYear.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([year, months]) => ({
          year,
          count: [...months.values()].reduce((a, b) => a + b, 0),
          months: [...months.entries()]
            .sort((a, b) => b[0] - a[0])
            .map(([month, count]) => ({ month, count }))
        }))
    })
    const openYear = ref<number | null>(null)

    const otdPhotos = ref<Photo[]>([])
    const currentYear = new Date().getFullYear()
    const onThisDay = computed(() => {
      const byYear = new Map<number, Photo>()
      for (const p of otdPhotos.value) {
        const y = photoLocalDate(p).getUTCFullYear()
        if (!byYear.has(y)) byYear.set(y, p)
      }
      return [...byYear.entries()]
        .sort(([a], [b]) => b - a)
        .map(([year, photo]) => {
          const n = currentYear - year
          return {
            year,
            photo,
            label: $gettext(n === 1 ? '%{n} year ago' : '%{n} years ago', { n })
          }
        })
    })
    const otdTitle = computed(() => $gettext('On this day'))

    const countLabel = computed(
      () => `${photos.value.length} ${$gettext(photos.value.length === 1 ? 'item' : 'items')}`
    )
    const topYear = computed(() =>
      photos.value[0] ? photoLocalDate(photos.value[0]).getUTCFullYear() : null
    )

    // layout justificado: filas de alto fijo, ancho proporcional al aspect ratio
    const layoutRows = (list: Photo[]): RowItem[][] => {
      const cw = containerW.value > 0 ? containerW.value : 900
      const rows: RowItem[][] = []
      let row: Photo[] = []
      let arSum = 0
      const flush = (atTarget: boolean) => {
        const h = atTarget ? TARGET_H : Math.round((cw - (row.length - 1) * GAP) / (arSum || 1))
        const items = row.map((p) => {
          const r = aspect(p)
          const hh = Math.min(Math.max(h, 120), 320)
          return { photo: p, width: Math.round(r * hh), height: hh }
        })
        rows.push(items)
        row = []
        arSum = 0
      }
      for (const p of list) {
        row.push(p)
        arSum += aspect(p)
        const h = (cw - (row.length - 1) * GAP) / (arSum || 1)
        if (h <= TARGET_H) flush(true)
      }
      if (row.length) flush(false)
      return rows
    }

    const dayRows = (list: Photo[]) => layoutRows(list)

    const thumbSrc = (p: Photo) => previews.value[`${p.id}|400`] ?? ''

    /**
     * Cada celda pide su miniatura al acercarse a la pantalla. Antes se pedían
     * las de TODOS los meses cargados nada más recibirlos: con una biblioteca
     * grande son miles de peticiones de las que se ven veinte (issue #173).
     */
    const loadThumb = (p: ThumbTarget): void => void ensurePreview(p, 400)

    const viewerList = ref<Photo[] | null>(null)
    const viewerIndex = ref(0)
    const albumFor = ref<Photo | null>(null)

    const openViewer = (list: Photo[], p: Photo) => {
      viewerList.value = list
      viewerIndex.value = list.indexOf(p)
    }

    const formatDay = (d: Date) =>
      new Intl.DateTimeFormat(navigator.language || 'en', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
      }).format(d)

    const monthName = (m: number) =>
      new Intl.DateTimeFormat(navigator.language || 'en', {
        month: 'short',
        timeZone: 'UTC'
      }).format(new Date(Date.UTC(2000, m - 1, 1)))

    const toggleYear = (year: number) => {
      openYear.value = openYear.value === year ? null : year
    }

    // Hora local, no UTC: el agrupado por meses y días usa getFullYear/getMonth,
    // así que un corte en UTC desplazaba el salto un día en UTC+1/+2 y el timeline
    // abría con la cabecera del mes siguiente (issue #183).
    const jumpToYear = (year: number) => {
      void jumpTo(Math.floor(new Date(year, 11, 31, 23, 59, 59).getTime() / 1000))
    }
    const jumpToMonth = (year: number, month: number) => {
      void jumpTo(Math.floor(new Date(year, month, 0, 23, 59, 59).getTime() / 1000))
    }
    const jumpToPhoto = (p: Photo): void => {
      void jumpTo(p.takenAt)
    }

    let ro: ResizeObserver | null = null
    let obs: IntersectionObserver | null = null
    onMounted(async () => {
      await init()
      startWatching()
      try {
        spaces.value = await fetchSpaces()
      } catch {
        /* sin selector de espacio si el backend no lo sirve (versión anterior) */
      }
      try {
        years.value = await fetchCalendar()
      } catch {
        /* sin scrubber si falla */
      }
      try {
        const h = await fetchHighlights()
        otdPhotos.value = h.photos
      } catch {
        /* sin tira de highlights si falla */
      }
      const measure = () => {
        if (scrollEl.value) containerW.value = Math.max(0, scrollEl.value.clientWidth - 16)
      }
      if (scrollEl.value) {
        measure()
        ro = new ResizeObserver(measure)
        ro.observe(scrollEl.value)
      }
      obs = new IntersectionObserver(
        (entries) => {
          if (entries[0].isIntersecting && !exhausted.value) void loadMore()
        },
        { rootMargin: '1500px' }
      )
      if (sentinel.value) obs.observe(sentinel.value)
    })

    onBeforeUnmount(() => {
      ro?.disconnect()
      obs?.disconnect()
      // Cierra el stream de avisos: al volver a la vista se reabre.
      stopWatching()
    })

    return {
      photos,
      loading,
      error,
      months,
      years,
      railYears,
      topYear,
      startAt,
      sentinel,
      scrollEl,
      onThisDay,
      otdTitle,
      jumpToPhoto,
      albumFor,
      countLabel,
      viewerList,
      viewerIndex,
      openViewer,
      formatDay,
      monthName,
      loadThumb,
      jumpTo,
      jumpToYear,
      jumpToMonth,
      toggleYear,
      openYear,
      dayRows,
      rescan,
      retry,
      thumbSrc,
      ensurePreview,
      ensureOriginal,
      spaces,
      space,
      onSpaceChange
    }
  }
})
</script>

<style scoped>
.photos-view {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.photos-toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--oc-role-outline-variant, #bfc8cc);
}
.photos-title {
  font-size: 1.1rem;
  font-weight: 600;
  margin: 0;
}
.photos-progress,
.photos-count {
  font-size: 0.8rem;
  color: var(--oc-role-on-surface-variant, #40484c);
}
.photos-space {
  margin-left: auto;
  max-width: 220px;
  padding: 4px 8px;
  font-size: 0.8rem;
  color: var(--oc-role-on-surface, inherit);
  background: var(--oc-role-surface, #fff);
  border: 1px solid var(--oc-role-outline-variant, #bfc8cc);
  border-radius: 6px;
}
.photos-error {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 8px 16px;
  padding: 10px 14px;
  border-radius: 8px;
  background: var(--oc-role-error-container, #ffdad6);
  color: var(--oc-role-on-error-container, #410002);
}
.photos-error-text {
  flex: 1;
}
.photos-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 32px;
  text-align: center;
  color: var(--oc-role-on-surface-variant, #40484c);
}
.photos-empty p {
  margin: 0;
}
.photos-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.photos-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 0 8px;
  scrollbar-gutter: stable;
}
/* Barra de desplazamiento visible: el host usa barras superpuestas que solo
   aparecen al hacer scroll, y en una biblioteca grande parece que la vista no
   tiene scroll. */
.photos-scroll {
  scrollbar-width: thin;
  scrollbar-color: var(--oc-role-outline-variant, #bfc8cc) transparent;
}
.photos-scroll::-webkit-scrollbar {
  width: 10px;
}
.photos-scroll::-webkit-scrollbar-track {
  background: transparent;
}
.photos-scroll::-webkit-scrollbar-thumb {
  background: var(--oc-role-outline-variant, #bfc8cc);
  border-radius: 6px;
  border: 2px solid transparent;
  background-clip: content-box;
}
.photos-scroll::-webkit-scrollbar-thumb:hover {
  background: var(--oc-role-outline, #70787c);
  background-clip: content-box;
}

/* On this day */
.otd-block {
  padding: 8px 4px 4px;
}
.otd-title {
  margin: 0 0 6px;
  font-size: 0.95rem;
  font-weight: 700;
}
.otd {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding: 0 0 6px;
}
.otd-card {
  position: relative;
  flex: 0 0 auto;
  width: 150px;
  height: 110px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
  background: var(--oc-role-surface-container, #f6f8fa);
}
.otd-card img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.otd-label {
  position: absolute;
  left: 6px;
  bottom: 6px;
  color: #fff;
  font-size: 0.78rem;
  font-weight: 600;
  text-shadow: 0 1px 5px rgba(0, 0, 0, 0.75);
}

.photos-month-header {
  position: sticky;
  top: 0;
  z-index: 2;
  margin: 0;
  padding: 10px 4px 6px;
  font-size: 1rem;
  font-weight: 700;
  text-transform: capitalize;
  background: var(--oc-role-surface, #fff);
}
.photos-day-header {
  position: sticky;
  top: 36px;
  z-index: 1;
  margin: 0;
  padding: 6px 0;
  font-size: 0.8rem;
  font-weight: 500;
  text-transform: none;
  background: var(--oc-role-surface, #fff);
}
.photos-day-header::first-letter {
  text-transform: uppercase;
}
.photos-day-header span {
  color: var(--oc-role-on-surface-variant, #40484c);
  margin-left: 0.5em;
}
.photos-rows {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-bottom: 6px;
}
.photos-row {
  display: flex;
  gap: 3px;
}
.photos-cell {
  position: relative;
  flex: 0 0 auto;
  background: var(--oc-role-surface-container, #f6f8fa);
  overflow: hidden;
}
.photos-item {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  cursor: pointer;
  background: none;
}
.photos-item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.photos-video-badge {
  position: absolute;
  right: 4px;
  bottom: 4px;
  font-size: 0.7rem;
  color: #fff;
  background: rgba(0, 0, 0, 0.55);
  border-radius: 4px;
  padding: 1px 6px;
}
.photos-add {
  position: absolute;
  right: 4px;
  top: 4px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  border: 0;
  padding: 0;
  background: rgba(0, 0, 0, 0.5);
  color: #fff;
  font-size: 1rem;
  line-height: 1;
  opacity: 0;
  transition: opacity 0.12s ease;
}
/* Solo se ve al pasar el ratón, pero con el foco del teclado también: si no,
   se tabula a un botón invisible (issue #182). */
.photos-cell:hover .photos-add,
.photos-add:focus-visible {
  opacity: 1;
}
.photos-sentinel {
  height: 1px;
}

/* Rewind */
.rewind {
  flex: 0 0 48px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 0;
  overflow-y: auto;
  border-left: 1px solid var(--oc-role-outline-variant, #bfc8cc);
}
.rewind-item {
  border: 0;
  background: none;
  cursor: pointer;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--oc-role-on-surface-variant, #40484c);
  padding: 2px 6px;
  border-radius: 10px;
}
.rewind-item:hover {
  background: var(--oc-role-surface-container, #f6f8fa);
}
.rewind-item.active {
  background: var(--oc-role-primary, #00677f);
  color: #fff;
}
.rewind-now {
  font-size: 1rem;
}
.rewind-month {
  border: 0;
  background: none;
  cursor: pointer;
  font-size: 0.66rem;
  color: var(--oc-role-on-surface-variant, #40484c);
  padding: 1px 4px;
  border-radius: 8px;
}
.rewind-month:hover {
  background: var(--oc-role-surface-container, #f6f8fa);
  color: var(--oc-role-primary, #00677f);
}
</style>
