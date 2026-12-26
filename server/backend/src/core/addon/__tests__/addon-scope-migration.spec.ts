/**
 * planning#868 follow-up: an addon moved from `@dominevo/addon-series-scraper`
 * to `@apocaliss92/addon-series-scraper` under the SAME addon id. Observed on
 * prod 2026-12-02: uninstalling the old package left its entry (and runner) in
 * the registry, `restartAddon` respawned it from the deleted dir, and every
 * install of the new package was skipped as "claiming a running addon id".
 */
import type { AddonDeclaration, IScopedLogger, LogExtras } from '@dominevo/types'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CapabilityService } from '../../capability/capability.service'
import { ConfigService } from '../../config/config.service'
import { EventBusService } from '../../events/event-bus.service'
import { LoggingService } from '../../logging/logging.service'
import { MoleculerService } from '../../moleculer/moleculer.service'
import { StorageService } from '../../storage/storage.service'
import { StreamProbeService } from '../../streaming/stream-probe.service'
import { uninstallPackage, type AddonUninstallSeam } from '../addon-uninstall'
import {
  AddonRegistryService,
  PACKAGE_DIR_MISSING_REASON,
  diskClaimKey,
  shouldEvictMissingOnDisk,
} from '../addon-registry.service.js'

/** An instance of `ctor` carrying only `members` — the typed stand-in for a collaborator. */
function stubOf<T extends object>(ctor: { readonly prototype: T }, members: object): T {
  const instance: T = Object.create(ctor.prototype)
  for (const [key, value] of Object.entries(members)) {
    Object.defineProperty(instance, key, { value, writable: true, configurable: true })
  }
  return instance
}

const ID = 'series-scraper'
const OLD_PKG = '@dominevo/addon-series-scraper'
const NEW_PKG = '@apocaliss92/addon-series-scraper'

type WarnMock = ReturnType<typeof vi.fn<(message: string, extras?: LogExtras) => void>>

function harness(): {
  readonly registry: AddonRegistryService
  readonly addonsRoot: string
  readonly warn: WarnMock
  readonly stopped: string[]
  readonly entries: Map<string, Record<string, unknown>>
} {
  const warn: WarnMock = vi.fn<(message: string, extras?: LogExtras) => void>()
  const sink: IScopedLogger = {
    info: vi.fn(),
    warn,
    error: vi.fn(),
    debug: vi.fn(),
    child: () => sink,
    withTags: () => sink,
  }
  const stopped: string[] = []
  const moleculer = stubOf(MoleculerService, {
    broker: {
      nodeID: 'hub',
      call: async (action: string, params: { name: string }) => {
        if (action === '$process.stop') stopped.push(params.name)
        return {}
      },
    },
    childRegistry: {},
    setRunnerIdResolver: () => undefined,
    rescreenRemoteNodes: () => undefined,
  })
  const registry = new AddonRegistryService(
    stubOf(LoggingService, { createLogger: () => sink }),
    stubOf(EventBusService, { emit: () => undefined, subscribe: () => () => undefined }),
    stubOf(ConfigService, { get: () => undefined }),
    stubOf(StorageService, {}),
    stubOf(CapabilityService, { setRegistry: () => undefined }),
    moleculer,
    stubOf(StreamProbeService, {}),
  )
  Reflect.set(registry, 'capabilityRegistry', {
    unregisterProvider: () => undefined,
    unregisterAllWrappersForAddon: () => undefined,
    declareFromManifest: () => undefined,
  })
  Reflect.set(registry, 'customActionRegistry', { unregisterAddon: () => undefined })
  const addonsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-migration-'))
  process.env.DOMINEVO_ADDONS_DIR = addonsRoot
  const entries = Reflect.get(registry, 'addonEntries') as Map<string, Record<string, unknown>>
  return { registry, addonsRoot, warn, stopped, entries }
}

function writePackage(addonsRoot: string, pkg: string): string {
  const dir = path.join(addonsRoot, pkg)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: pkg,
      version: '1.0.0',
      dominevo: { addons: [{ id: ID, name: ID, entry: 'dist/index.js' }] },
    }),
  )
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'dist', 'index.js'),
    'class A { async initialize() {} }\nmodule.exports = { default: A }\n',
  )
  return dir
}

function oldEntry(addonDir: string): Record<string, unknown> {
  const declaration = { id: ID, name: ID } as AddonDeclaration
  return {
    addon: { manifest: { id: ID, name: ID } },
    initialized: false,
    source: 'installed',
    packageName: OLD_PKG,
    packageVersion: '0.1.20',
    declaredCapabilities: [],
    addonDir,
    declaration,
  }
}

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('(a)(b) eviction is judged per package claim, not per addon id', () => {
  it('evicts the old package entry when only ANOTHER-scope package declares the id', () => {
    const claims = new Set([diskClaimKey(NEW_PKG, ID)])
    const entry = { source: 'installed' as const, packageName: OLD_PKG }
    expect(shouldEvictMissingOnDisk(entry, ID, claims)).toBe(true)
  })

  it('keeps an entry whose own package still declares the id', () => {
    const claims = new Set([diskClaimKey(OLD_PKG, ID), diskClaimKey(NEW_PKG, ID)])
    const entry = { source: 'installed' as const, packageName: OLD_PKG }
    expect(shouldEvictMissingOnDisk(entry, ID, claims)).toBe(false)
  })

  it('loadNewAddons drops the uninstalled owner and no longer reports a running-id claim', async () => {
    const h = harness()
    cleanup.push(h.addonsRoot)
    const oldDir = path.join(h.addonsRoot, OLD_PKG) // deleted: never written
    writePackage(h.addonsRoot, NEW_PKG)
    h.entries.set(ID, oldEntry(oldDir))

    await h.registry.loadNewAddons()

    expect(h.entries.get(ID)?.['packageName']).toBe(NEW_PKG)
    const claimWarnings = h.warn.mock.calls.filter(([m]) =>
      m.includes('claiming a running addon id'),
    )
    expect(claimWarnings).toEqual([])
  })

  it('never evicts a closure builtin because an addons-dir twin declares its id', () => {
    const claims = new Set([diskClaimKey(NEW_PKG, ID)])
    const builtin = { source: 'installed' as const, packageName: '@dominevo/server' }
    expect(shouldEvictMissingOnDisk(builtin, ID, claims)).toBe(false)
  })

  it('keeps the entry of the SAME package after a normal version bump (updatePackage)', async () => {
    const h = harness()
    cleanup.push(h.addonsRoot)
    const dir = writePackage(h.addonsRoot, OLD_PKG)
    const entry = oldEntry(dir)
    h.entries.set(ID, entry)

    await h.registry.loadNewAddons()

    expect(h.entries.get(ID)).toBe(entry)
    expect(h.stopped).toEqual([])
  })

  it('stops the runner of the evicted forked owner', async () => {
    const h = harness()
    cleanup.push(h.addonsRoot)
    writePackage(h.addonsRoot, NEW_PKG)
    const entry = oldEntry(path.join(h.addonsRoot, OLD_PKG))
    entry['initialized'] = true
    entry['declaration'] = { id: ID, name: ID, execution: { group: 'ml' } } as AddonDeclaration
    h.entries.set(ID, entry)

    await h.registry.loadNewAddons()

    expect(h.stopped.length).toBeGreaterThan(0)
  })
})

describe('(c) a builtin is never judged by its package dir', () => {
  it('restartAddon does not refuse a @dominevo/server entry whose dir has no package.json', async () => {
    const h = harness()
    cleanup.push(h.addonsRoot)
    const entry = oldEntry(path.join(h.addonsRoot, 'closure-system'))
    entry['packageName'] = '@dominevo/server'
    h.entries.set(ID, entry)

    const res = await h.registry.restartAddon(ID)

    expect(res.error ?? '').not.toContain(PACKAGE_DIR_MISSING_REASON)
  })
})

describe('(c) restartAddon refuses an addon whose package dir is gone', () => {
  it('returns the typed reason and never respawns', async () => {
    const h = harness()
    cleanup.push(h.addonsRoot)
    h.entries.set(ID, oldEntry(path.join(h.addonsRoot, OLD_PKG)))

    const res = await h.registry.restartAddon(ID)

    expect(res.success).toBe(false)
    expect(res.error).toContain(PACKAGE_DIR_MISSING_REASON)
    expect(h.stopped).toEqual([])
  })
})

describe('(a) the hub uninstall result names the addon ids the package owned', () => {
  it('reads the ids before the package is removed', async () => {
    let installed = true
    const seam: AddonUninstallSeam = {
      isProtected: () => false,
      listHubPackages: () =>
        installed ? [{ name: NEW_PKG, version: '1.0.0', addonIds: [ID] }] : [],
      uninstallOnHub: async () => {
        installed = false
      },
      listAgents: async () => [],
      agentAddons: async () => [],
      agentUndeploy: async () => ({}),
      recordedPackages: async () => [],
      notePackageUndeployed: async () => undefined,
    }
    const res = await uninstallPackage(seam, { packageName: NEW_PKG })
    expect(res.results[0]?.addonIds).toEqual([ID])
  })
})
