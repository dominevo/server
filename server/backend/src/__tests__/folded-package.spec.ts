/**
 * planning#1330 S0 — a package folded into the closure is a leftover wherever
 * else it is installed. One derived rule; the hub loader, the healthy-boot
 * sweep and the agent scan all answer it.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { AddonLoader, AddonManifest } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT_BOOTSTRAP_PACKAGES } from '../core/agent/agent-registry.service.js'
import {
  foldedPackagesOfRoster,
  isFoldedLeftover,
  listScopedPackageDirs,
  readClosureBuiltinIds,
  readPackageAddonIds,
} from '../folded-package.js'
import {
  discoverFoldedLeftovers,
  executeSingleCopyCleanup,
  planSingleCopyCleanup,
} from '../single-copy-cleanup.js'

describe('isFoldedLeftover', () => {
  const closure = new Set(['terminal', 'device-history'])
  it('is true only when EVERY id is a closure builtin', () => {
    expect(isFoldedLeftover('@dominevo/addon-terminal', ['terminal'], closure)).toBe(true)
    expect(isFoldedLeftover('@dominevo/addon-mixed', ['terminal', 'extra'], closure)).toBe(false)
    expect(isFoldedLeftover('@dominevo/addon-none', [], closure)).toBe(false)
  })
  it('never judges the closure carrier or a foreign scope', () => {
    expect(isFoldedLeftover('@dominevo/server', ['terminal'], closure)).toBe(false)
    expect(isFoldedLeftover('@other/addon-terminal', ['terminal'], closure)).toBe(false)
  })
  it('reads a roster by package', () => {
    expect(
      foldedPackagesOfRoster(
        [
          { id: 'terminal', packageName: '@dominevo/addon-terminal' },
          { id: 'terminal', packageName: '@dominevo/server' },
          { id: 'x', packageName: '@dominevo/addon-x' },
        ],
        closure,
      ),
    ).toEqual(['@dominevo/addon-terminal'])
  })
})

describe('hub fixture: the closure declares id X, the addons dir holds a stale package declaring X', () => {
  let root: string
  const silent = (): void => {}
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'folded-hub-'))
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  function writePackage(dir: string, name: string): string {
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name,
        version: '1.0.0',
        dominevo: {
          addons: [
            {
              id: 'terminal',
              entry: './dist/a.mjs',
              execution: { isolate: true },
            },
          ],
        },
      }),
    )
    fs.writeFileSync(
      path.join(dir, 'dist', 'a.mjs'),
      'export default class A { async initialize() {} async shutdown() {} }\n',
    )
    return dir
  }

  it('registers one entry from the closure; the sweep then removes folder and manifest row', async () => {
    const closure = writePackage(path.join(root, 'closure'), '@dominevo/server')
    const addonsDir = path.join(root, 'addons')
    const stale = writePackage(
      path.join(addonsDir, '@dominevo', 'addon-terminal'),
      '@dominevo/addon-terminal',
    )
    new AddonManifest(addonsDir).upsert('@dominevo/addon-terminal', {
      version: '1.0.0',
      source: 'npm',
    })

    const loader = new AddonLoader()
    await loader.loadFromAddonDir(closure)
    await loader.loadFromDirectory(addonsDir, ['@dominevo/server'])
    const entries = loader.listAddons().filter((a) => a.declaration.id === 'terminal')
    expect(entries).toHaveLength(1)
    expect(entries[0]?.packageName).toBe('@dominevo/server')

    const log: string[] = []
    const candidates = discoverFoldedLeftovers(
      {
        addonRoot: addonsDir,
        closureBuiltinIds: readClosureBuiltinIds(closure),
      },
      {
        exists: (p) => fs.existsSync(p),
        readVersion: () => '1.0.0',
        listScopedPackages: (r) => [
          {
            name: '@dominevo/addon-terminal',
            dir: path.join(r, '@dominevo', 'addon-terminal'),
          },
        ],
        readAddonIds: readPackageAddonIds,
      },
    )
    expect(candidates.map((c) => c.path)).toEqual([stale])
    const plan = planSingleCopyCleanup({
      activeRoot: path.join(root, 'server-root', 'current'),
      closureResolvedFrom: path.join(root, 'server-root', 'current', 'node_modules', 'x'),
      bootHealthy: true,
      nodePathEntries: [],
      candidates,
    })
    const result = await executeSingleCopyCleanup(
      plan,
      {
        exists: (p) => fs.existsSync(p),
        rename: (a, b) => fs.renameSync(a, b),
        remove: (p) => fs.rmSync(p, { recursive: true, force: true }),
        dropManifestRow: (pkg) => new AddonManifest(addonsDir).remove(pkg),
      },
      (line) => log.push(line),
    )
    expect(result.removed).toEqual([stale])
    expect(fs.existsSync(stale)).toBe(false)
    expect(new AddonManifest(addonsDir).get('@dominevo/addon-terminal')).toBeNull()
    expect(log.join('\n')).toMatch(/@dominevo\/addon-terminal.*package-folded-into-closure/)
    void silent
  })

  it('baked mode (no active closure) leaves the leftover alone', async () => {
    const stale = path.join(root, 'addons', '@dominevo', 'addon-terminal')
    const plan = planSingleCopyCleanup({
      activeRoot: null,
      closureResolvedFrom: null,
      bootHealthy: true,
      nodePathEntries: [],
      candidates: [
        {
          kind: 'folded-package-leftover',
          path: stale,
          pkg: '@dominevo/addon-terminal',
          version: '1.0.0',
        },
      ],
    })
    expect(plan.blocked).toBe(true)
    expect(plan.remove).toEqual([])
  })
})

describe('the stale sweep keeps a spawned closure builtin', () => {
  it('an agent addon reporting the closure package is bootstrap, never "not installed on the hub"', () => {
    expect(AGENT_BOOTSTRAP_PACKAGES.has('@dominevo/server')).toBe(true)
  })
})

describe('listScopedPackageDirs', () => {
  it('ignores a <pkg>.removing-<ts> aside and folders without a package.json', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-list-'))
    try {
      for (const sub of ['addon-a', 'addon-a.removing-123']) {
        fs.mkdirSync(path.join(root, '@dominevo', sub), { recursive: true })
        fs.writeFileSync(path.join(root, '@dominevo', sub, 'package.json'), '{}')
      }
      fs.mkdirSync(path.join(root, '@dominevo', 'empty'), { recursive: true })
      expect(listScopedPackageDirs(root).map((p) => p.name)).toEqual(['@dominevo/addon-a'])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
