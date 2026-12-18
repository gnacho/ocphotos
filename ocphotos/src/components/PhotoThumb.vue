<template>
  <img
    ref="el"
    :src="src || BLANK"
    :alt="alt"
    :data-loaded="src ? 'true' : 'false'"
    loading="lazy"
    decoding="async"
    @error="onError"
  />
</template>

<script lang="ts">
import { defineComponent, onBeforeUnmount, onMounted, ref, watch, type PropType } from 'vue'
import type { ThumbTarget } from '../composables/usePhotoLibrary'

/** GIF transparente de 1x1: deja ver el fondo de la celda sin icono de rota. */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

/**
 * Celda de la rejilla. Las vistas pedían la miniatura de TODAS las fotos
 * cargadas nada más recibir la página: con varios miles de fotos eso son miles
 * de peticiones simultáneas de las que solo unas pocas se ven (issue #173).
 * Aquí cada celda pide la suya cuando se acerca a la pantalla.
 *
 * La raíz es el propio <img> a propósito: así hereda el atributo de scope del
 * padre y los estilos que cada vista ya tiene para `.celda img` siguen valiendo.
 */
export default defineComponent({
  name: 'PhotoThumb',
  props: {
    /** Foto o portada de la celda; se emite tal cual en `visible`. */
    photo: { type: Object as PropType<ThumbTarget>, required: true },
    /** URL ya cacheada, o cadena vacía mientras no haya ninguna. */
    src: { type: String, default: '' },
    alt: { type: String, default: '' },
    /** Margen de precarga alrededor de la pantalla. */
    rootMargin: { type: String, default: '400px' }
  },
  emits: {
    visible: (photo: ThumbTarget) => !!photo
  },
  setup(props, { emit }) {
    const el = ref<HTMLElement | null>(null)
    let observer: IntersectionObserver | null = null
    let onScreen = false
    // Si el presupuesto de memoria revoca una miniatura que sigue a la vista, se
    // vuelve a pedir. El tope corta en seco cualquier ciclo pedir/revocar.
    let asked = 0

    const request = () => {
      if (props.src || asked >= 3) return
      asked++
      emit('visible', props.photo)
    }

    onMounted(() => {
      // Sin IntersectionObserver (navegador antiguo) se carga de inmediato: más
      // peticiones, pero nunca una celda en blanco.
      if (typeof IntersectionObserver === 'undefined') {
        onScreen = true
        request()
        return
      }
      observer = new IntersectionObserver(
        (entries) => {
          onScreen = entries.some((entry) => entry.isIntersecting)
          if (onScreen) request()
        },
        { rootMargin: props.rootMargin }
      )
      if (el.value) observer.observe(el.value)
    })

    onBeforeUnmount(() => {
      observer?.disconnect()
      observer = null
    })

    // Otra foto en la misma celda (rejilla reciclada o filtro aplicado): el
    // contador vuelve a cero y se pide la nueva si ya está a la vista.
    watch(
      () => props.photo?.id,
      () => {
        asked = 0
        if (onScreen) request()
      }
    )

    watch(
      () => props.src,
      (url) => {
        if (!url && onScreen) request()
      }
    )

    const onError = (e: Event) => {
      const img = e.target as HTMLImageElement
      img.style.opacity = '0.15'
      img.onerror = null
    }

    return { el, BLANK, onError }
  }
})
</script>
