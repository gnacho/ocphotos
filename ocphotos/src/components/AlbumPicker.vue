<template>
  <div class="ap-backdrop" @click.self="$emit('close')">
    <!-- El diálogo se anunciaba sin nombre, no recibía el foco, no se cerraba
         con Escape y dejaba tabular por detrás (issue #182). -->
    <div
      ref="modal"
      class="ap-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ap-title"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <header class="ap-header">
        <h2 id="ap-title" v-text="$gettext('Add to album')" />
        <button class="ap-x" :aria-label="$gettext('Close')" @click="$emit('close')">×</button>
      </header>

      <!-- Un /api/albums caído pintaba "No albums yet", igual que no tener
           ninguno, y cada fallo de escritura cerraba el modal mudo (issue #178). -->
      <p v-if="error" class="ap-error" role="alert" v-text="error" />

      <div class="ap-list">
        <p v-if="loadFailed" class="ap-note">
          <span v-text="$gettext('The albums could not be loaded')" />
          <button class="ap-retry" @click="load" v-text="$gettext('Retry')" />
        </p>
        <p v-else-if="albums.length === 0" class="ap-note" v-text="$gettext('No albums yet')" />
        <button
          v-for="a in albums"
          :key="a.id"
          class="ap-item"
          :class="{ sel: selected === a.id }"
          :aria-pressed="selected === a.id"
          @click="selected = a.id"
        >
          <span v-text="a.name" />
          <span class="ap-item-count" v-text="String(a.count)" />
        </button>
      </div>

      <form class="ap-new" @submit.prevent="createAndAdd">
        <input v-model="newName" class="ap-input" :placeholder="$gettext('New album')" />
        <button type="submit" class="ap-btn" v-text="$gettext('Create')" />
      </form>

      <footer class="ap-footer">
        <button
          class="ap-btn ap-btn-primary"
          :disabled="!selected"
          @click="add"
          v-text="$gettext('Add')"
        />
      </footer>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, nextTick, onMounted, ref } from 'vue'
import { useGettext } from 'vue3-gettext'
import { usePhotoLibrary, errorMessage, Album } from '../composables/usePhotoLibrary'

export default defineComponent({
  name: 'AlbumPicker',
  props: {
    assetId: { type: Number, required: true }
  },
  emits: ['close', 'added'],
  setup(props, { emit }) {
    const { $gettext } = useGettext()
    const { fetchAlbums, createAlbum, addToAlbum } = usePhotoLibrary()
    const albums = ref<Album[]>([])
    const selected = ref<number | null>(null)
    const newName = ref('')
    const error = ref<string | null>(null)
    const loadFailed = ref(false)

    const load = async () => {
      error.value = null
      try {
        albums.value = await fetchAlbums()
        loadFailed.value = false
      } catch (e) {
        albums.value = []
        loadFailed.value = true
        error.value = errorMessage(e)
      }
    }

    const modal = ref<HTMLElement | null>(null)

    onMounted(async () => {
      // El foco entra en el diálogo: si no, las flechas y el tabulador siguen
      // actuando sobre la rejilla de detrás (issue #182).
      await nextTick()
      modal.value?.focus()
      await load()
    })

    /** Escape cierra y el tabulador no sale del diálogo (issue #182). */
    const onKeydown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        emit('close')
        return
      }
      if (e.key !== 'Tab' || !modal.value) return
      const focusable = Array.from(
        modal.value.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input, [href], select, textarea'
        )
      ).filter((el) => el.tabIndex !== -1)
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === modal.value)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }

    const add = async () => {
      if (!selected.value) return
      error.value = null
      try {
        await addToAlbum(selected.value, [props.assetId])
      } catch (e) {
        error.value = `${$gettext('Could not add the photo to the album')}: ${errorMessage(e)}`
        return
      }
      emit('added')
      emit('close')
    }

    const createAndAdd = async () => {
      const name = newName.value.trim()
      if (!name) return
      error.value = null
      let id: number
      try {
        id = await createAlbum(name)
      } catch (e) {
        error.value = `${$gettext('Could not create the album')}: ${errorMessage(e)}`
        return
      }
      try {
        await addToAlbum(id, [props.assetId])
      } catch (e) {
        // El álbum YA está creado: antes se vaciaba el nombre y no se decía
        // nada, así que al reintentar se creaba un segundo álbum igual. Ahora se
        // deja seleccionado el que existe para que "Add" reintente sobre él.
        // Primero la recarga (vacía el aviso) y después el mensaje, o el refresco
        // de la lista se llevaría por delante la explicación del fallo.
        await load()
        error.value = `${$gettext('The album was created, but the photo could not be added')}: ${errorMessage(e)}`
        selected.value = id
        return
      }
      newName.value = ''
      emit('added')
      emit('close')
    }

    return {
      modal,
      albums,
      selected,
      newName,
      error,
      loadFailed,
      load,
      onKeydown,
      add,
      createAndAdd
    }
  }
})
</script>

<style scoped>
.ap-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-index-modal, 9999);
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
}
.ap-modal {
  display: flex;
  flex-direction: column;
  width: min(460px, 92vw);
  max-height: 80vh;
  background: var(--oc-role-surface, #fff);
  color: var(--oc-role-on-surface, #191c1d);
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid var(--oc-role-outline-variant, #bfc8cc);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
}
.ap-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border-bottom: 1px solid var(--oc-role-outline-variant, #bfc8cc);
}
.ap-header h2 {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
}
.ap-x {
  border: 0;
  background: none;
  font-size: 1.4rem;
  line-height: 1;
  cursor: pointer;
  color: inherit;
}
.ap-list {
  flex: 1;
  overflow-y: auto;
  padding: 6px 8px;
  min-height: 120px;
}
.ap-note {
  color: var(--oc-role-on-surface-variant, #40484c);
  text-align: center;
  padding: 16px;
}
.ap-error {
  margin: 0;
  padding: 10px 16px;
  font-size: 0.85rem;
  background: var(--oc-role-error-container, #ffdad6);
  color: var(--oc-role-on-error-container, #410002);
}
.ap-retry {
  margin-left: 8px;
  border: 0;
  background: none;
  cursor: pointer;
  color: var(--oc-role-primary, #00677f);
  text-decoration: underline;
}
.ap-item {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 9px 10px;
  border: 0;
  border-radius: 8px;
  cursor: pointer;
  text-align: left;
  background: none;
  color: inherit;
  font-size: 0.9rem;
}
.ap-item:hover {
  background: var(--oc-role-surface-container, #f6f8fa);
}
.ap-item.sel {
  background: var(--oc-role-primary, #00677f);
  color: #fff;
}
.ap-item-count {
  color: var(--oc-role-on-surface-variant, #40484c);
}
.ap-item.sel .ap-item-count {
  color: #fff;
}
.ap-new {
  display: flex;
  gap: 8px;
  padding: 8px 16px;
  border-top: 1px solid var(--oc-role-outline-variant, #bfc8cc);
}
.ap-input {
  flex: 1;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 0.9rem;
  border: 1px solid var(--oc-role-outline-variant, #bfc8cc);
  background: var(--oc-role-surface, #fff);
  color: var(--oc-role-on-surface, #191c1d);
}
.ap-footer {
  display: flex;
  justify-content: flex-end;
  padding: 8px 16px 12px;
}
.ap-btn {
  padding: 7px 14px;
  border-radius: 8px;
  cursor: pointer;
  font-size: 0.9rem;
  border: 1px solid var(--oc-role-outline-variant, #bfc8cc);
  background: var(--oc-role-surface, #fff);
  color: var(--oc-role-on-surface, #191c1d);
}
.ap-btn-primary {
  background: var(--oc-role-primary, #00677f);
  color: #fff;
  border-color: transparent;
}
.ap-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
