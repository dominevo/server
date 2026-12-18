/**
 * planning#1330 S2/S3 — the two retired npm packages are leftovers of the REAL
 * closure manifest, so the healthy-boot sweep removes the installed copies.
 * The closure side is `packages/system/package.json` itself (not a fixture),
 * so an id that stops being a builtin, or a rename, turns this red.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isFoldedLeftover, readClosureBuiltinIds, readPackageAddonIds } from '../folded-package.js'
import { planClosureBuiltinCandidates } from '../agent/addon-scan.js'
import { readPackageManifestAddons } from '../agent/agent-group-runner.js'
import { discoverFoldedLeftovers } from '../single-copy-cleanup.js'

const SYSTEM_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/system',
)

const RETIRED = [
  { name: '@dominevo/addon-provider-personal-devices', addonId: 'provider-personal-devices' },
  { name: '@dominevo/addon-terminal', addonId: 'terminal' },
] as const

describe('the retired addon packages are folded leftovers of the real closure manifest', () => {
  const closureIds = readClosureBuiltinIds(SYSTEM_DIR)

  it.each(RETIRED)('$name: its id is a closure builtin and the package is a leftover', (p) => {
    expect(closureIds.has(p.addonId)).toBe(true)
    expect(isFoldedLeftover(p.name, [p.addonId], closureIds)).toBe(true)
  })

  describe('an addons dir holding both old copies', () => {
    let root: string
    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'folded-s2s3-'))
      for (const p of RETIRED) {
        const dir = path.join(root, p.name)
        fs.mkdirSync(path.join(dir), { recursive: true })
        fs.writeFileSync(
          path.join(dir, 'package.json'),
          JSON.stringify({
            name: p.name,
            version: '0.1.0',
            dominevo: { addons: [{ id: p.addonId, entry: './dist/index.js' }] },
          }),
        )
      }
    })
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

    it('the sweep discovers both for removal', () => {
      const candidates = discoverFoldedLeftovers(
        { addonRoot: root, closureBuiltinIds: closureIds },
        {
          exists: (p) => fs.existsSync(p),
          readVersion: () => '0.1.0',
          listScopedPackages: () =>
            RETIRED.map((p) => ({ name: p.name, dir: path.join(root, p.name) })),
          readAddonIds: readPackageAddonIds,
        },
      )
      expect(candidates.map((c) => c.pkg).sort()).toEqual(RETIRED.map((p) => p.name).sort())
    })
  })
})

describe('terminal python requirements resolve from the closure builtin directory', () => {
  it('an agent spawns terminal with addonDir = the system root, and the declared requirements file is there', () => {
    const candidates = planClosureBuiltinCandidates(SYSTEM_DIR, {
      isLoaded: () => false,
      groupIdOf: (decl) => decl.id,
    })
    const terminal = candidates.find((c) => c.addonId === 'terminal')
    expect(terminal?.addonDir).toBe(SYSTEM_DIR)

    // The runner joins the manifest path to `spec.addonDir` (installManifestPythonDeps);
    // the hub passes the same directory (`resolveBuiltinsDir()`).
    const declared = readPackageManifestAddons(SYSTEM_DIR)?.declarations.find(
      (d) => d.id === 'terminal',
    )
    const requirements = declared?.python?.requirements
    expect(requirements).toBeDefined()
    expect(fs.existsSync(path.join(SYSTEM_DIR, requirements ?? ''))).toBe(true)
  })
})
