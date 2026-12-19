// happy-dom no trae IntersectionObserver y las celdas de la rejilla lo usan para
// pedir su miniatura al entrar en pantalla. El doble global da por visible todo
// lo que se observa, que es el caso útil en los tests de vista: lo que se monta
// se ve. Un spec que necesite controlar el momento exacto (PhotoThumb.spec.ts)
// pisa este doble con vi.stubGlobal y su propia versión manual.

type ObserverCallback = (
  entries: IntersectionObserverEntry[],
  observer: IntersectionObserver
) => void

class AutoIntersectionObserver {
  readonly root: Element | null = null
  readonly rootMargin = ''
  readonly thresholds: ReadonlyArray<number> = []
  private readonly callback: ObserverCallback

  constructor(callback: ObserverCallback) {
    this.callback = callback
  }

  observe(target: Element): void {
    this.callback(
      [{ isIntersecting: true, target } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver
    )
  }

  unobserve(): void {}

  disconnect(): void {}

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }
}

// Se sobrescribe siempre: el IntersectionObserver de happy-dom existe pero nunca
// avisa, porque sin layout real nada llega a cruzar el viewport.
Object.defineProperty(globalThis, 'IntersectionObserver', {
  configurable: true,
  writable: true,
  value: AutoIntersectionObserver
})
