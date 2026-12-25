#!/usr/bin/env node
// Fails when pnpm-lock.yaml no longer pins the overrides declared in
// pnpm-workspace.yaml, and when anyone moves those overrides back into the
// `pnpm` field of package.json.
//
// Both halves have bitten this repo. Dependabot regeneration has dropped the
// lockfile block before, silently reintroducing the vulnerabilities the
// overrides were there to close. And the declaration itself used to live in
// `pnpm.overrides`, which pnpm 11 ignores with nothing but a warning, so the
// pins vanished the moment a newer pnpm touched the tree (#232).

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

// Reads a top-level `overrides:` mapping out of a YAML file without pulling in
// a parser. Values are plain scalars here, so a line match is enough; keys may
// be quoted because of the `pkg@<range` form.
function readOverridesBlock(text) {
  const section = text.match(/^overrides:\n((?:(?: {2}\S.*)?\n)+)/m)
  const found = {}
  if (!section) return found
  for (const line of section[1].split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const entry = line.match(/^ {2}('[^']+'|"[^"]+"|[^:]+):\s*(.+)$/)
    if (!entry) continue
    const key = entry[1].replace(/^['"]|['"]$/g, '')
    found[key] = entry[2].trim().replace(/^['"]|['"]$/g, '')
  }
  return found
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const declared = readOverridesBlock(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'))
const pinned = readOverridesBlock(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'))

const problems = []

if (pkg.pnpm?.overrides) {
  problems.push(
    'package.json declares pnpm.overrides, which pnpm 11 ignores. ' +
      'Move these entries to the overrides block of pnpm-workspace.yaml.'
  )
}

if (!Object.keys(declared).length) {
  problems.push('pnpm-workspace.yaml declares no overrides, so nothing is pinned.')
}

for (const [name, expected] of Object.entries(declared)) {
  const actual = pinned[name]
  if (actual === undefined)
    problems.push(`${name}: declared in pnpm-workspace.yaml but missing from pnpm-lock.yaml`)
  else if (actual !== String(expected))
    problems.push(`${name}: lock has "${actual}", pnpm-workspace.yaml declares "${expected}"`)
}

for (const name of Object.keys(pinned)) {
  if (!(name in declared))
    problems.push(`${name}: pinned in pnpm-lock.yaml but not declared in pnpm-workspace.yaml`)
}

if (problems.length) {
  console.error('pnpm overrides are out of sync:')
  for (const problem of problems) console.error(`  - ${problem}`)
  console.error('Run "pnpm install --no-frozen-lockfile" to regenerate the lockfile.')
  process.exit(1)
}

const count = Object.keys(declared).length
console.log(`pnpm overrides match the lockfile (${count} pinned).`)
