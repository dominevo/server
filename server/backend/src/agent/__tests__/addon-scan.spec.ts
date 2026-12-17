/**
 * Which dirs the agent scans — the single-copy collapse, on the agent.
 *
 * The defect these pin was measured on the live cluster 2026-08-11: both agents
 * carried `@dominevo/server/system` in their addon root (1.2.61 / 1.2.62) while running
 * a 1.2.78 closure, because the old self-heal only wrote that copy when it was
 * ABSENT and nothing ever refreshed it. `bootCoreAddons` itself needs a broker
 * and real contexts, so the decision lives in `addon-scan.ts` as pure data —
 * the same extraction `infra-boot-plan.ts` got after 2026-08-08.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveRunnerId } from '@dominevo/types'
import {
  BUILTINS_PACKAGE,
  mergeClosureCandidates,
  planAgentAddonScan,
  planClosureBuiltinCandidates,
  resolveAddonPackageDirs,
} from '../addon-scan.js'

describe('resolveAddonPackageDirs', () => {
  let root: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-addon-scan-'))
  })
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  function writePkg(dir: string, name: string, version = '1.0.0'): void {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version }))
  }

  it('finds scoped and flat packages, and skips exactly the named scoped one', () => {
    writePkg(path.join(root, '@dominevo', 'server'), BUILTINS_PACKAGE)
    writePkg(
      path.join(root, '@dominevo', 'addon-platform-probe-native'),
      '@dominevo/addon-platform-probe-native',
    )
    writePkg(path.join(root, 'legacy-addon'), 'legacy-addon')

    const all = resolveAddonPackageDirs(root)
    expect(all.map((d) => path.basename(d)).sort()).toEqual([
      'addon-platform-probe-native',
      'legacy-addon',
      'server',
    ])

    // The non-framework infra provider must survive the skip — it is the reason
    // the scan exists at all.
    const skipped = resolveAddonPackageDirs(root, [BUILTINS_PACKAGE])
    expect(skipped.map((d) => path.basename(d)).sort()).toEqual([
      'addon-platform-probe-native',
      'legacy-addon',
    ])
  })

  it('matches the skip list the way AddonLoader.loadFromDirectory does', () => {
    // `<scope>/<name>` for a scoped dir — NOT the bare directory basename, or
    // the hub and the agent would exclude different things from one list.
    writePkg(path.join(root, '@dominevo', 'server'), BUILTINS_PACKAGE)
    expect(resolveAddonPackageDirs(root, ['server'])).toHaveLength(1)
    expect(resolveAddonPackageDirs(root, ['@dominevo/server'])).toHaveLength(0)
  })

  it('tolerates a missing addons dir', () => {
    expect(resolveAddonPackageDirs(path.join(root, 'nope'))).toEqual([])
  })
})

describe('planAgentAddonScan', () => {
  let root: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-addon-plan-'))
  })
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  function writePkg(dir: string, name: string, version = '1.0.0'): void {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version }))
  }

  it('loads builtins from the CLOSURE and drops the addon-root copy', () => {
    // The live 2026-08-11 shape: a stale copy beside a current closure.
    writePkg(path.join(root, '@dominevo', 'system'), BUILTINS_PACKAGE, '1.2.61')
    writePkg(path.join(root, '@dominevo', 'addon-pipeline'), '@dominevo/addon-pipeline')
    const closure = path.join(root, 'closure', 'node_modules', '@dominevo', 'system')
    writePkg(closure, BUILTINS_PACKAGE, '1.2.78')

    const plan = planAgentAddonScan(root, closure)

    // Closure FIRST, and the stale copy nowhere. AddonLoader keys on
    // declaration.id, so a plan containing both would be last-load-wins —
    // the builtins a node runs would depend on readdir order.
    expect(plan[0]).toBe(closure)
    expect(plan.some((d) => d === path.join(root, '@dominevo', 'system'))).toBe(false)
    expect(plan).toHaveLength(2)
  })

  it('is non-empty on a greenfield node with no addons at all', () => {
    // Guards the early return in `bootCoreAddons`: with the self-heal gone,
    // an empty addon root must still scan the closure, or the node exits
    // before the D87 guard can name what it is missing.
    const closure = path.join(root, 'closure', 'node_modules', '@dominevo', 'system')
    writePkg(closure, BUILTINS_PACKAGE, '1.2.78')
    expect(planAgentAddonScan(path.join(root, 'addons'), closure)).toEqual([closure])
  })

  it('falls back to the addon-root copy when the closure is unresolvable', () => {
    // Near-impossible in a live agent (main.ts statically imports the package),
    // but a node with neither source must fail through the D87 guard, not boot
    // silently — so when there is no closure the copy is NOT skipped.
    const copy = path.join(root, '@dominevo', 'system')
    writePkg(copy, BUILTINS_PACKAGE, '1.2.61')
    expect(planAgentAddonScan(root, null)).toEqual([copy])
  })
})

describe('folded leftovers and closure builtins on an agent (planning#1330)', () => {
  let root: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-folded-scan-'))
  })
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  function writeManifest(dir: string, name: string, addons: readonly object[]): void {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name, version: '1.0.0', dominevo: { addons } }),
    )
  }

  it('skips a package whose every addon id the closure declares, and logs it by name', () => {
    writeManifest(path.join(root, '@dominevo', 'addon-terminal'), '@dominevo/addon-terminal', [
      { id: 'terminal' },
    ])
    writeManifest(path.join(root, '@dominevo', 'addon-real'), '@dominevo/addon-real', [
      { id: 'real' },
    ])
    const skipped: string[] = []
    const dirs = resolveAddonPackageDirs(root, [], {
      builtinIds: new Set(['terminal']),
      onSkip: (pkg, reason) => skipped.push(`${pkg}: ${reason}`),
    })
    expect(dirs.map((d) => path.basename(d))).toEqual(['addon-real'])
    expect(skipped).toHaveLength(1)
    expect(skipped[0]).toMatch(/@dominevo\/addon-terminal.*folded/)
  })

  it('spawns an isolated any-node closure builtin once, from the closure dir; never hub-forwarder/platform-probe/hub-only', () => {
    const closure = path.join(root, 'closure')
    writeManifest(closure, '@dominevo/server', [
      { id: 'terminal', execution: { isolate: true, placement: 'any-node' } },
      { id: 'hub-forwarder', execution: { placement: 'agent-only' } },
      { id: 'platform-probe', execution: { placement: 'any-node' } },
      {
        id: 'device-history',
        execution: { isolate: true, placement: 'hub-only' },
      },
      { id: 'in-process' },
    ])
    const candidates = planClosureBuiltinCandidates(closure, {
      isLoaded: () => false,
      groupIdOf: (decl) => resolveRunnerId(decl, decl.id),
    })
    expect(candidates.map((c) => [c.addonId, c.addonDir, c.groupId])).toEqual([
      ['terminal', closure, 'terminal'],
    ])
    expect(candidates[0]?.packageName).toBe('@dominevo/server')
    const again = planClosureBuiltinCandidates(closure, {
      isLoaded: (id) => id === 'terminal',
      groupIdOf: (decl) => resolveRunnerId(decl, decl.id),
    })
    expect(again).toEqual([])
  })

  it('the infra scan (planAgentAddonScan) never plans a folded leftover', () => {
    writeManifest(path.join(root, '@dominevo', 'addon-terminal'), '@dominevo/addon-terminal', [
      { id: 'terminal' },
    ])
    writeManifest(path.join(root, '@dominevo', 'addon-real'), '@dominevo/addon-real', [
      { id: 'real' },
    ])
    const skipped: string[] = []
    const plan = planAgentAddonScan(root, null, {
      builtinIds: new Set(['terminal']),
      onSkip: (pkg) => skipped.push(pkg),
    })
    expect(plan.map((d) => path.basename(d))).toEqual(['addon-real'])
    expect(skipped).toEqual(['@dominevo/addon-terminal'])
  })

  it('a closure builtin beats an addon-root candidate of the same id, and the skip is reported', () => {
    const cand = (addonId: string, addonDir: string) => ({
      groupId: addonId,
      addonId,
      addonDir,
      version: '1.0.0',
      packageName: 'p',
      packageVersion: '1.0.0',
      capabilities: [],
    })
    const dupes: string[] = []
    const merged = mergeClosureCandidates(
      [cand('terminal', '/closure')],
      [cand('terminal', '/root/terminal'), cand('real', '/root/real')],
      (id, dir) => dupes.push(`${id}@${dir}`),
    )
    expect(merged.map((c) => `${c.addonId}@${c.addonDir}`)).toEqual([
      'terminal@/closure',
      'real@/root/real',
    ])
    expect(dupes).toEqual(['terminal@/root/terminal'])
  })
})
