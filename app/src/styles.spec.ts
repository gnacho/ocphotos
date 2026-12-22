import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { Scanner } from '@tailwindcss/oxide'
import { __unstable__loadDesignSystem } from 'tailwindcss'
import { describe, expect, it } from 'vitest'

/**
 * A class with a variant that the engine cannot build is dead markup: it sits in
 * the HTML, nothing matches it, and the build stays green because Tailwind never
 * sees a mistake. That is how the chrome lost every hover (#217): the palette was
 * hand-written as classes inside `@layer utilities`, which in Tailwind v4 is the
 * native CSS at-rule, so the engine expanded nothing in there and `hover:bg-raised`
 * and friends compiled to nothing at all.
 *
 * So this asks the real engine, loaded from the real stylesheet, to build every
 * class the real scanner finds in the sources, and fails on the ones it cannot.
 */

const APP = path.resolve(import.meta.dirname, '..')
const SRC = path.join(APP, 'src')
const MODULES = path.join(APP, 'node_modules')

/** Resolve an `@import`ed stylesheet the way the build does. */
function resolveStylesheet(id: string, base: string): string {
  if (id.startsWith('.')) return path.resolve(base, id)
  if (id.endsWith('.css')) return path.join(MODULES, id)
  const dir = path.join(MODULES, id)
  const meta = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
  const entry =
    meta.exports?.['.']?.style ?? meta.style ?? meta.exports?.['.']?.default ?? meta.main
  for (const candidate of [entry, 'index.css']) {
    if (candidate && existsSync(path.join(dir, candidate))) return path.join(dir, candidate)
  }
  throw new Error(`no stylesheet for ${id}`)
}

function loadDesignSystem(css: string) {
  return __unstable__loadDesignSystem(css, {
    base: SRC,
    async loadStylesheet(id: string, base: string) {
      const file = resolveStylesheet(id, base)
      return { path: file, base: path.dirname(file), content: await readFile(file, 'utf8') }
    },
    async loadModule() {
      throw new Error('the stylesheet is not supposed to load JS plugins')
    },
  })
}

/**
 * The utility at the end of a candidate, with the variant chain removed. Only a
 * colon outside brackets separates variants; `data-[a:b]:flex` has one variant.
 */
function utilityOf(candidate: string): string | null {
  let depth = 0
  let cut = -1
  for (let i = 0; i < candidate.length; i++) {
    const char = candidate[i]
    if (char === '[') depth++
    else if (char === ']') depth--
    else if (char === ':' && depth === 0) cut = i
  }
  return cut === -1 ? null : candidate.slice(cut + 1)
}

/**
 * The scanner is deliberately over-inclusive: it reports anything that could be a
 * class, so plain source text such as `xmlns:oc` or `blob:thumb` comes back too.
 * Those have nothing to do with CSS, and a whitelist of them would rot, so instead
 * the chain is checked against the variants the engine actually knows about.
 */
function hasKnownVariants(candidate: string, known: Set<string>): boolean {
  const utility = utilityOf(candidate)
  if (utility === null) return false
  const chain = candidate.slice(0, candidate.length - utility.length - 1).split(':').filter(Boolean)
  return chain.every((variant) => {
    if (variant.startsWith('[') || variant.startsWith('@')) return true
    let name = variant.replace(/-?\[.*$/, '').replace(/\/.*$/, '')
    for (const prefix of ['group-', 'peer-', 'has-', 'not-', 'in-']) {
      if (name.startsWith(prefix)) name = name.slice(prefix.length)
    }
    return known.has(name) || known.has(name.replace(/-.*$/, ''))
  })
}

/**
 * Every source that ends up as markup. The specs are left out on purpose: this
 * very file names classes inside strings, and the scanner, which only matches
 * text, would report them as used by the app.
 */
function scanSources(): string[] {
  return new Scanner({
    sources: [
      { base: SRC, pattern: '**/*', negated: false },
      { base: SRC, pattern: '**/*.spec.{ts,tsx}', negated: true },
    ],
  }).scan()
}

describe('the stylesheet', () => {
  it('builds every variant class the sources use', async () => {
    const design = await loadDesignSystem(await readFile(path.join(SRC, 'index.css'), 'utf8'))
    const known = new Set(design.getVariants().map((variant) => variant.name))
    expect(known.size).toBeGreaterThan(20)

    const classes = scanSources().filter((candidate) => hasKnownVariants(candidate, known))
    expect(classes.length).toBeGreaterThan(100)

    const built = design.candidatesToCss(classes)
    const dead = classes.filter((_, i) => built[i] === null).sort()
    expect(dead).toEqual([])
  })

  it('notices a palette declared where the engine cannot see it', async () => {
    // The shape of the bug, so the check above is known to be able to fail. Both
    // stylesheets paint the same colour and both build, but only the theme one is
    // a utility the engine owns and can put a variant on. The `@layer` one is
    // opaque CSS it copies through, which is why `hover:` against it compiled to
    // nothing and the hover was dead in the browser.
    const asLayer = await loadDesignSystem(
      '@import "tailwindcss";\n@layer utilities {\n  .bg-token { background-color: rebeccapurple; }\n}',
    )
    const asTheme = await loadDesignSystem(
      '@import "tailwindcss";\n@theme {\n  --color-token: rebeccapurple;\n}',
    )
    expect(asTheme.candidatesToCss(['hover:bg-token'])[0]).not.toBeNull()
    expect(asLayer.candidatesToCss(['hover:bg-token'])[0]).toBeNull()
  })

  it('keeps the palette resolving on the element so the dark theme still applies', async () => {
    // `@theme inline` is load-bearing. A non-inline theme colour is emitted as a
    // custom property on `:root` and computed there, where `--ocm-*` always holds
    // the light value, so `.dark` would stop changing anything. Inlined, the
    // utility carries `rgb(var(--ocm-*))` and the element resolves it.
    const design = await loadDesignSystem(await readFile(path.join(SRC, 'index.css'), 'utf8'))
    const rules = design.candidatesToCss([
      'bg-surface',
      'bg-raised',
      'text-main',
      'text-dim',
      'text-faint',
      'bg-app',
      'border-app',
      'hover:bg-raised',
    ])
    for (const rule of rules) {
      expect(rule).toMatch(/var\(--ocm-[a-z]+\)/)
    }
  })
})
