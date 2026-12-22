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

function valueExportsOf(file: string): string[] {
  const text = fs.readFileSync(file, 'utf-8')
  return [...text.matchAll(/^export (?:async )?(?:function|const|class|let) (\w+)/gm)].map(
    (m) => m[1] ?? '',
  )
}

describe('block shared state modules', () => {
  for (const [module, names] of Object.entries(BLOCK_SHARED_STATE_MODULES)) {
    it(`${module}: the redirect names every value it exports`, () => {
      const actual = valueExportsOf(path.join(TYPES_SRC, `${module}.ts`))
      expect([...names].sort()).toEqual([...actual].sort())
    })
  }

  it('/addon exports every redirected name', async () => {
    const addon: Record<string, unknown> = await import('@dominevo/types/addon')
    const missing = Object.values(BLOCK_SHARED_STATE_MODULES)
      .flat()
      .filter((name) => !(name in addon))
    expect(missing).toEqual([])
  })

  /** Module-level singletons that are safe to hold a copy of, and why. */
  const NOT_SHARED: Readonly<Record<string, string>> = {
    'catalogs/audio-classmap.ts': 'lookup table filled at load from constants',
    'catalogs/event-taxonomy.ts': 'table filled at load by the module itself',
    'composition/helpers/catalog.ts': 'lookup table filled at load from constants',
    'composition/helpers/history-window.ts': 'Intl formatter cache',
    'device/cap-vocabulary/action-index.ts': 'index built from constants',
    'device/cap-vocabulary/command-catalog.ts': 'index built from constants',
    'device/icon-catalog.ts': 'search-word cache',
    'expression/compile.ts': 'compile cache, pure',
    'helpers/process-time-zone.ts': 'warn-once flag',
    'i18n/addon-catalogs-node.ts': 'file scan cache, node only',
    'i18n/framework-catalogs-node.ts': 'file lookup cache, node only',
    'migrations/api/migration-api-ports.ts': 'WeakMap keyed by the api object itself',
    'notification/email-mime.ts': 'boundary counter',
    'notification/system-event-classes.ts': 'lookup table filled at load from constants',
    'notification/system-event-families.ts': 'lookup table filled at load from constants',
    'time/clock-range.ts': 'host zone cache',
    'time/time-spec.ts': 'Intl formatter cache',
    'time/time-window-flip.ts': 'jump cache, pure',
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
