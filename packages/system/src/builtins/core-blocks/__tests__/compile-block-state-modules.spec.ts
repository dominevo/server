/**
 * The list of `@dominevo/types` modules a core block must NOT bundle a private
 * copy of (planning#1413) stays true.
 *
 *  - every value a listed module exports is in the redirect list, and `/addon`
 *    exports it (a missing name would be a link error in the block's process);
 *  - a module that gains a process-wide mutable singleton is either listed or
 *    named below as a pure cache / self-contained table. The scan is a heuristic
 *    on purpose: it fails loudly so a person decides, it does not prove.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BLOCK_SHARED_STATE_MODULES } from '../compile-block.js'

const TYPES_SRC = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../types/src',
)

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      out.push(...walk(full))
    } else if (/\.ts$/.test(entry.name) && !/\.(spec|d)\.ts$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

/**
 * The VALUE names a module exports, whichever way it spells them: a declaration
 * (`function`, `const`, `let`, `class`, `enum`), or an export list (`export { a, b as c }`,
 * with or without a `from`). Type-only exports are erased at run time and not counted.
 */
export function valueExportsOf(text: string): string[] {
  const names: string[] = []
  for (const m of text.matchAll(
    /^export (?:async )?(?:function\*?|const enum|const|class|let|enum) (\w+)/gm,
  )) {
    names.push(m[1] ?? '')
  }
  for (const m of text.matchAll(/^export (?!type\b)\{([^}]*)\}/gm)) {
    for (const part of (m[1] ?? '').split(',')) {
      const item = part.trim()
      if (item === '' || /^type\s/.test(item)) continue
      names.push((item.split(/\s+as\s+/).pop() ?? '').trim())
    }
  }
  return names
}

describe('block shared state modules', () => {
  for (const [module, { shared, seams }] of Object.entries(BLOCK_SHARED_STATE_MODULES)) {
    it(`${module}: the redirect names every value it exports`, () => {
      const actual = valueExportsOf(fs.readFileSync(path.join(TYPES_SRC, `${module}.ts`), 'utf-8'))
      expect([...shared, ...seams].sort()).toEqual([...actual].sort())
    })
  }

  it('the export reader sees declarations, lists, renames and enums, and skips types', () => {
    const found = valueExportsOf(
      [
        'export function a() {}',
        'export const b = 1',
        'export class C {}',
        'export enum D { X }',
        'export const enum E { X }',
        'let local = 1',
        'export { local as f, g }',
        "export { h } from './h.js'",
        'export { type I, j }',
        'export type { K }',
        'export interface L {}',
      ].join('\n'),
    )
    expect(found.sort()).toEqual(['C', 'D', 'E', 'a', 'b', 'f', 'g', 'h', 'j'])
  })

  it('/addon exports every redirected name', async () => {
    const addon: Record<string, unknown> = await import('@dominevo/types/addon')
    const missing = Object.values(BLOCK_SHARED_STATE_MODULES)
      .flatMap((m) => m.shared)
      .filter((name) => !(name in addon))
    expect(missing).toEqual([])
    // The seams stay out of /addon: a block must not be able to reset shared state.
    const leaked = Object.values(BLOCK_SHARED_STATE_MODULES)
      .flatMap((m) => m.seams)
      .filter((name) => name in addon)
    expect(leaked).toEqual([])
  })

  /** Module-level singletons that are safe to hold a copy of, and why. */
  const NOT_SHARED: Readonly<Record<string, string>> = {
    'capabilities/notification-rules.cap.ts':
      'constant table of retired picture names, never written',
    'catalogs/audio-classmap.ts': 'lookup table filled at load from constants',
    'catalogs/event-taxonomy.ts': 'table filled at load by the module itself',
    'composition/helpers/catalog.ts': 'lookup table filled at load from constants',
    'composition/helpers/history-window.ts': 'Intl formatter cache',
    'device/cap-vocabulary/action-index.ts': 'index built from constants',
    'device/cap-vocabulary/command-catalog.ts': 'index built from constants',
    'device/icon-catalog.ts': 'search-word cache',
    'device/light-color.ts': 'lookup table filled at load from constants',
    'device/tile/detail-readings.ts': 'lookup tables filled at load from constants',
    'expression/compile.ts': 'compile cache, pure',
    'helpers/process-time-zone.ts': 'warn-once flag',
    'i18n/addon-catalogs-node.ts': 'file scan cache, node only',
    'i18n/framework-catalogs-node.ts': 'file lookup cache, node only',
    'migrations/api/migration-api-ports.ts': 'WeakMap keyed by the api object itself',
    'notification/email-mime.ts': 'boundary counter',
    'notification/system-event-classes.ts': 'lookup table filled at load from constants',
    'notification/system-event-families.ts': 'lookup table filled at load from constants',
    'schemas/notification-text-lines.ts': 'letter width cache, pure',
    'search/device-kind-names.ts': 'lookup tables filled at load from constants',
    'time/clock-range.ts': 'host zone cache',
    'time/time-spec.ts': 'Intl formatter cache',
    'time/time-window-flip.ts': 'jump cache, pure',
    'time/zoned-clock.ts': 'Intl formatter cache',
    'notification/open-target.ts': 'lookup table filled at load from constants',
  }
  const SINGLETON =
    /^(?:export )?let \w+|^(?:export )?const \w+(?:: [^=]+)? = new (?:Map|WeakMap|WeakSet|AsyncLocalStorage)(?:<[^()]*>)?\(|^(?:export )?const \w+(?:: [^=]+)? = new Set(?:<[^()]*>)?\(\)/m

  it('every module-level mutable singleton of the types package is listed or named', () => {
    const found = walk(TYPES_SRC)
      .filter((f) => SINGLETON.test(fs.readFileSync(f, 'utf-8')))
      .map((f) => path.relative(TYPES_SRC, f).split(path.sep).join('/'))
    const listed = Object.keys(BLOCK_SHARED_STATE_MODULES).map((m) => `${m}.ts`)
    const unknown = found.filter((f) => !listed.includes(f) && !(f in NOT_SHARED))
    expect(unknown).toEqual([])
    // A stale allow-list entry is the same lie in reverse.
    const stale = Object.keys(NOT_SHARED).filter((f) => !found.includes(f))
    expect(stale).toEqual([])
  })
})
