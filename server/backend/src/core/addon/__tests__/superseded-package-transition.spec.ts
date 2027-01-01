/**
 * An addon moves into a bundle of its scope while the hub runs both (D1342).
 *
 * The retired package ships one addon; the new version of the bundle ships that
 * addon next to its own, under the same id. The hub holds both packages: the
 * cases below are the orders in which that can be met (the update lands while
 * the old runner is up, a restart in between, an update that is put back), and
 * the removal of the retired package, once and only with its replacement in
 * place.
 */
import type { IScopedLogger, LogExtras } from '@dominevo/types'
import { AddonLoader, AddonManifest, readSupersededPackages } from '@dominevo/server/system'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveAddonPackageDirs } from '../../../agent/addon-scan.js'
import {
  discoverSupersededPackages,
  executeSingleCopyCleanup,
  planSingleCopyCleanup,
  type CleanupPlan,
} from '../../../single-copy-cleanup.js'
import { CapabilityService } from '../../capability/capability.service'
import { ConfigService } from '../../config/config.service'
import { EventBusService } from '../../events/event-bus.service'
import { LoggingService } from '../../logging/logging.service'
import { MoleculerService } from '../../moleculer/moleculer.service'
import { StorageService } from '../../storage/storage.service'
import { StreamProbeService } from '../../streaming/stream-probe.service'
import { AddonRegistryService } from '../addon-registry.service.js'

const LIBRARY = 'library'
const CONVERTER = 'converter'
const BUNDLE = '@acme/addon-z-library'
// Sorts before the bundle: a scan in name order meets the retired package first.
const RETIRED = '@acme/addon-a-converter'

/** An instance of `ctor` carrying only `members` — the typed stand-in for a collaborator. */
function stubOf<T extends object>(ctor: { readonly prototype: T }, members: object): T {
  const instance: T = Object.create(ctor.prototype)
  for (const [key, value] of Object.entries(members)) {
    Object.defineProperty(instance, key, { value, writable: true, configurable: true })
  }
  return instance
}

type WarnMock = ReturnType<typeof vi.fn<(message: string, extras?: LogExtras) => void>>

interface Harness {
  readonly registry: AddonRegistryService
  readonly addonsRoot: string
  readonly warn: WarnMock
  readonly stopped: string[]
  readonly spawned: string[]
  readonly entries: Map<string, Record<string, unknown>>
  /** A runner connects: the registry sees it on this connection from now on. */
  readonly connect: (childId: string, incarnation: number) => void
  /** A runner's connection closes. */
  readonly disconnect: (childId: string) => void
  /** The frame a runner sends once its addons started, naming them. */
  readonly childStarted: (childId: string, incarnation: number, addonIds: readonly string[]) => void
}

const roots: string[] = []
afterEach(() => {
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function harness(): Harness {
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
  const spawned: string[] = []
  const connected = new Map<string, number>()
  const moleculer = stubOf(MoleculerService, {
    broker: {
      nodeID: 'hub',
      call: async (action: string, params: { name?: string; runnerId?: string }) => {
        if (action === '$process.stop' && params.name !== undefined) stopped.push(params.name)
        if (action === '$process.spawnRunner' && params.runnerId !== undefined) {
          spawned.push(params.runnerId)
        }
        return {}
      },
    },
    childRegistry: {
      listChildren: () =>
        [...connected].map(([childId, incarnation]) => ({ childId, caps: [], incarnation })),
    },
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
  Reflect.set(registry, 'customActionRegistry', {
    unregisterAddon: () => undefined,
    registerAddon: () => undefined,
  })
  const addonsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'superseded-transition-'))
  roots.push(addonsRoot)
  process.env.DOMINEVO_ADDONS_DIR = addonsRoot
  const entries: unknown = Reflect.get(registry, 'addonEntries')
  if (!(entries instanceof Map)) throw new Error('the registry keeps its entries in a Map')
  const apply: unknown = Reflect.get(registry, 'applyChildCustomActions')
  if (typeof apply !== 'function') throw new Error('the registry applies a child description')
  return {
    registry,
    addonsRoot,
    warn,
    stopped,
    spawned,
    entries,
    connect: (childId, incarnation) => connected.set(childId, incarnation),
    disconnect: (childId) => connected.delete(childId),
    childStarted: (childId, incarnation, addonIds) => {
      connected.set(childId, incarnation)
      Reflect.apply(apply, registry, [
        {
          childId,
          caps: [],
          incarnation,
          customActions: Object.fromEntries(addonIds.map((id) => [id, {}])),
        },
      ])
    },
  }
}

/** How one entry of a written package differs from a plain hub addon. */
interface EntryShape {
  /** The entry's module throws when it is imported. */
  readonly broken?: readonly string[]
  /** Entries meant for agents only: the hub never registers them. */
  readonly agentOnly?: readonly string[]
}

function writePackage(
  addonsRoot: string,
  pkg: string,
  version: string,
  ids: readonly string[],
  shape: EntryShape = {},
): string {
  const dir = path.join(addonsRoot, pkg)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: pkg,
      version,
      dominevo: {
        addons: ids.map((id) => ({
          id,
          name: id,
          entry: `dist/${id}.js`,
          ...(shape.agentOnly?.includes(id) ? { execution: { placement: 'agent-only' } } : {}),
        })),
      },
    }),
  )
  for (const id of ids) {
    fs.writeFileSync(
      path.join(dir, 'dist', `${id}.js`),
      shape.broken?.includes(id)
        ? 'throw new Error("broken build")\n'
        : 'class A { async initialize() {} }\nmodule.exports = { default: A }\n',
    )
  }
  return dir
}

/** A registered entry as the hub holds it for a running forked addon. */
function runningEntry(
  id: string,
  pkg: string,
  version: string,
  addonDir: string,
): Record<string, unknown> {
  return {
    addon: { manifest: { id, name: id } },
    initialized: true,
    source: 'installed',
    packageName: pkg,
    packageVersion: version,
    declaredCapabilities: [],
    addonDir,
    declaration: { id, name: id, entry: `dist/${id}.js` },
  }
}

/** The hub before the update: the bundle ships one addon, the other package ships the converter. */
function hubWithBothPackages(): Harness {
  const h = harness()
  const bundleDir = writePackage(h.addonsRoot, BUNDLE, '1.0.0', [LIBRARY])
  const retiredDir = writePackage(h.addonsRoot, RETIRED, '0.1.5', [CONVERTER])
  h.entries.set(LIBRARY, runningEntry(LIBRARY, BUNDLE, '1.0.0', bundleDir))
  h.entries.set(CONVERTER, runningEntry(CONVERTER, RETIRED, '0.1.5', retiredDir))
  return h
}

const ownerOf = (h: Harness, id: string): unknown => h.entries.get(id)?.['packageName']

describe('the bundle is updated while the retired package still runs its addon', () => {
  it('the id is handed to the bundle: the old runner is stopped, the entry is not refused', async () => {
    const h = hubWithBothPackages()
    writePackage(h.addonsRoot, BUNDLE, '2.0.0', [LIBRARY, CONVERTER])

    await h.registry.loadNewAddons()

    expect(ownerOf(h, CONVERTER)).toBe(BUNDLE)
    expect(ownerOf(h, LIBRARY)).toBe(BUNDLE)
    expect(h.stopped).toContain(CONVERTER)
    expect(h.warn.mock.calls.filter(([m]) => m.includes('claiming a running addon id'))).toEqual([])
    // One entry per id: the retired package's is gone, not kept beside the new one.
    expect([...h.entries.keys()].filter((id) => id === CONVERTER)).toHaveLength(1)
    expect(h.registry.listAddonIdsForPackage(RETIRED)).toEqual([])
  })

  it('an update reconciles the registry by itself when the package gained an entry', async () => {
    const h = hubWithBothPackages()
    writePackage(h.addonsRoot, BUNDLE, '2.0.0', [LIBRARY, CONVERTER])

    expect(await h.registry.adoptPackageEntryChanges(BUNDLE)).toBe(true)

    expect(ownerOf(h, CONVERTER)).toBe(BUNDLE)
    expect(h.registry.listAddonIdsForPackage(BUNDLE).toSorted()).toEqual([CONVERTER, LIBRARY])
  })

  it('an update that moved no entry reads manifests and reconciles nothing', async () => {
    const h = hubWithBothPackages()
    writePackage(h.addonsRoot, BUNDLE, '1.0.1', [LIBRARY])
    const before = h.entries.get(CONVERTER)

    expect(await h.registry.adoptPackageEntryChanges(BUNDLE)).toBe(false)

    expect(h.entries.get(CONVERTER)).toBe(before)
    expect(h.stopped).toEqual([])
  })
})

describe('who serves an addon that runs in a runner', () => {
  /** The bundle was updated and the registry reconciled: the fork of the new runner returned. */
  async function afterTheFork(): Promise<Harness> {
    const h = hubWithBothPackages()
    writePackage(h.addonsRoot, BUNDLE, '2.0.0', [LIBRARY, CONVERTER])
    await h.registry.adoptPackageEntryChanges(BUNDLE)
    expect(ownerOf(h, CONVERTER)).toBe(BUNDLE)
    expect(h.entries.get(CONVERTER)?.['initialized']).toBe(true)
    return h
  }

  it('a fork that returned is not an addon that started: nobody serves it yet', async () => {
    const h = await afterTheFork()
    h.connect(CONVERTER, 7)

    expect(h.registry.servingPackageOf(CONVERTER)).toBeNull()
  })

  it('a runner that left before its addons started never served them', async () => {
    const h = await afterTheFork()
    h.connect(CONVERTER, 7)
    h.disconnect(CONVERTER)

    expect(h.registry.servingPackageOf(CONVERTER)).toBeNull()
    expect(await h.registry.awaitAddonsServedFrom(BUNDLE, [CONVERTER], 20)).toEqual({
      kind: 'not-served',
      addonIds: [CONVERTER],
    })
  })

  it('the bundle serves the addon once its runner said it started', async () => {
    const h = await afterTheFork()
    h.childStarted(CONVERTER, 7, [CONVERTER])

    expect(h.registry.servingPackageOf(CONVERTER)).toBe(BUNDLE)
  })

  it('a runner that started without the addon does not serve it', async () => {
    const h = await afterTheFork()
    h.childStarted(CONVERTER, 7, [])

    expect(h.registry.servingPackageOf(CONVERTER)).toBeNull()
  })

  it('what a runner said does not outlive it: the next one has to say it again', async () => {
    const h = await afterTheFork()
    h.childStarted(CONVERTER, 7, [CONVERTER])
    h.connect(CONVERTER, 8)
    expect(h.registry.servingPackageOf(CONVERTER)).toBeNull()

    h.disconnect(CONVERTER)
    expect(h.registry.servingPackageOf(CONVERTER)).toBeNull()

    // The same catalogs from another process: it is heard, though nothing in them changed.
    h.childStarted(CONVERTER, 9, [CONVERTER])
    expect(h.registry.servingPackageOf(CONVERTER)).toBe(BUNDLE)
  })

  it('a wait ends when the runner says the addon started, and everyone listening is told', async () => {
    const h = await afterTheFork()
    const told: number[] = []
    h.registry.onAddonsServed(() => told.push(1))
    const waiting = h.registry.awaitAddonsServedFrom(BUNDLE, [CONVERTER], 5_000)

    h.childStarted(CONVERTER, 7, [CONVERTER])

    expect(await waiting).toEqual({ kind: 'served' })
    expect(told).toEqual([1])
    // The same frame again (a cap of a device changed): nothing new was said.
    h.childStarted(CONVERTER, 7, [CONVERTER])
    expect(told).toEqual([1])
  })
})

describe('a bundle whose moved entry cannot be imported', () => {
  it('leaves the addon with the package that runs it, and the update is told so at once', async () => {
    const h = hubWithBothPackages()
    const before = h.entries.get(CONVERTER)
    writePackage(h.addonsRoot, BUNDLE, '2.0.0', [LIBRARY, CONVERTER], { broken: [CONVERTER] })

    await h.registry.adoptPackageEntryChanges(BUNDLE)

    expect(h.entries.get(CONVERTER)).toBe(before)
    expect(ownerOf(h, CONVERTER)).toBe(RETIRED)
    expect(h.stopped).toEqual([])
    expect(await h.registry.awaitAddonsServedFrom(BUNDLE, [CONVERTER], 5_000)).toEqual({
      kind: 'not-loaded',
      addonIds: [CONVERTER],
    })
  })
})

describe('an update of a package with an entry the hub never registers', () => {
  it('an entry for agents only is not a changed entry: nothing is reconciled', async () => {
    const h = harness()
    const AGENT_SIDE = 'agent-side'
    const shape = { agentOnly: [AGENT_SIDE] }
    const dir = writePackage(h.addonsRoot, BUNDLE, '1.0.0', [LIBRARY, AGENT_SIDE], shape)
    h.entries.set(LIBRARY, runningEntry(LIBRARY, BUNDLE, '1.0.0', dir))
    const scan = vi.spyOn(h.registry, 'loadNewAddons')

    writePackage(h.addonsRoot, BUNDLE, '1.0.1', [LIBRARY, AGENT_SIDE], shape)
    expect(await h.registry.adoptPackageEntryChanges(BUNDLE)).toBe(false)

    expect(scan).not.toHaveBeenCalled()
  })

  it('an entry that did not load is tried again at the next update', async () => {
    const h = harness()
    const dir = writePackage(h.addonsRoot, BUNDLE, '1.0.0', [LIBRARY, CONVERTER])
    h.entries.set(LIBRARY, runningEntry(LIBRARY, BUNDLE, '1.0.0', dir))

    expect(await h.registry.adoptPackageEntryChanges(BUNDLE)).toBe(true)
    expect(h.registry.listAddonIdsForPackage(BUNDLE).toSorted()).toEqual([CONVERTER, LIBRARY])
  })
})

describe('the hub restarts with both packages on disk', () => {
  it('a boot scan gives the id to the bundle whatever the retired package is called', async () => {
    const h = harness()
    writePackage(h.addonsRoot, BUNDLE, '2.0.0', [LIBRARY, CONVERTER])
    writePackage(h.addonsRoot, RETIRED, '0.1.5', [CONVERTER])
    const loader = new AddonLoader()

    await loader.loadFromDirectory(h.addonsRoot)

    const served = loader.listAddons().filter((a) => a.declaration.id === CONVERTER)
    expect(served.map((a) => a.packageName)).toEqual([BUNDLE])
  })
})

describe('the update is put back', () => {
  it('the retired package serves its addon again, and the bundle keeps only its own', async () => {
    const h = hubWithBothPackages()
    writePackage(h.addonsRoot, BUNDLE, '2.0.0', [LIBRARY, CONVERTER])
    await h.registry.loadNewAddons()
    expect(ownerOf(h, CONVERTER)).toBe(BUNDLE)

    // The restore of the backup: the bundle on disk ships one addon again.
    writePackage(h.addonsRoot, BUNDLE, '1.0.0', [LIBRARY])
    expect(await h.registry.adoptPackageEntryChanges(BUNDLE)).toBe(true)

    expect(ownerOf(h, CONVERTER)).toBe(RETIRED)
    expect(ownerOf(h, LIBRARY)).toBe(BUNDLE)
  })

  it('an update that never reached the disk changes nothing', async () => {
    const h = hubWithBothPackages()
    const before = h.entries.get(CONVERTER)

    await h.registry.loadNewAddons()

    expect(h.entries.get(CONVERTER)).toBe(before)
    expect(h.stopped).toEqual([])
    expect(readSupersededPackages(h.addonsRoot)).toEqual([])
  })
})

describe('the removal of the retired package', () => {
  interface Site {
    readonly root: string
    readonly addonsRoot: string
    readonly retiredDir: string
    readonly dataOfConverter: string
    readonly plan: (servedBy?: (addonId: string) => string | null) => CleanupPlan
    readonly sweep: (plan: CleanupPlan) => Promise<readonly string[]>
  }

  /** A data-root node: both packages installed, the converter's data folder and rows present. */
  async function site(): Promise<Site> {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'superseded-sweep-'))
    roots.push(root)
    const addonsRoot = path.join(root, 'addons')
    writePackage(addonsRoot, BUNDLE, '2.0.0', [LIBRARY, CONVERTER])
    const retiredDir = writePackage(addonsRoot, RETIRED, '0.1.5', [CONVERTER])
    const manifest = new AddonManifest(addonsRoot)
    manifest.upsert(BUNDLE, { version: '2.0.0', source: 'npm' })
    manifest.upsert(RETIRED, { version: '0.1.5', source: 'npm' })
    const dataOfConverter = path.join(root, 'addons-data', CONVERTER)
    fs.mkdirSync(dataOfConverter, { recursive: true })
    fs.writeFileSync(path.join(dataOfConverter, 'identity.json'), '{"kept":true}')
    const activeRoot = path.join(root, 'server-root', 'current')
    const plan = (servedBy?: (addonId: string) => string | null): CleanupPlan =>
      planSingleCopyCleanup({
        activeRoot,
        closureResolvedFrom: path.join(activeRoot, 'node_modules', 'x'),
        bootHealthy: true,
        nodePathEntries: [],
        candidates: discoverSupersededPackages(readSupersededPackages(addonsRoot), {
          exists: (p) => fs.existsSync(p),
          readVersion: () => '0.1.5',
        }),
        ...(servedBy !== undefined ? { servedBy } : {}),
      })
    const sweep = async (p: CleanupPlan): Promise<readonly string[]> => {
      const log: string[] = []
      await executeSingleCopyCleanup(
        p,
        {
          exists: (target) => fs.existsSync(target),
          rename: (a, b) => fs.renameSync(a, b),
          remove: (target) => fs.rmSync(target, { recursive: true, force: true }),
          dropManifestRow: (pkg) => new AddonManifest(addonsRoot).remove(pkg),
        },
        (line) => log.push(line),
      )
      return log
    }
    return { root, addonsRoot, retiredDir, dataOfConverter, plan, sweep }
  }

  it('waits while the retired package is still the one serving the addon', async () => {
    const s = await site()
    const plan = s.plan((id) => (id === CONVERTER ? RETIRED : BUNDLE))

    expect(plan.remove).toEqual([])
    expect(plan.keep[0]?.reason).toContain(`${BUNDLE} does not serve ${CONVERTER} here yet`)
    await s.sweep(plan)
    expect(fs.existsSync(s.retiredDir)).toBe(true)
    expect(new AddonManifest(s.addonsRoot).get(RETIRED)).not.toBeNull()
  })

  it('waits while nobody serves the addon (the new runner did not come up)', async () => {
    const s = await site()
    expect(s.plan(() => null).remove).toEqual([])
  })

  it('keeps the package when the process cannot say who serves what', async () => {
    const s = await site()
    const plan = s.plan()
    expect(plan.remove).toEqual([])
    expect(plan.keep[0]?.reason).toContain('cannot say which package serves')
  })

  it('removes the folder and the installed row once the bundle serves the addon, and only those', async () => {
    const s = await site()
    const log = await s.sweep(s.plan(() => BUNDLE))

    expect(fs.existsSync(s.retiredDir)).toBe(false)
    expect(new AddonManifest(s.addonsRoot).get(RETIRED)).toBeNull()
    expect(log.join('\n')).toMatch(new RegExp(`${RETIRED}.*package-superseded`))
    // What is keyed by the addon id stays: the data folder, and the bundle itself.
    expect(fs.readFileSync(path.join(s.dataOfConverter, 'identity.json'), 'utf-8')).toBe(
      '{"kept":true}',
    )
    expect(new AddonManifest(s.addonsRoot).get(BUNDLE)).not.toBeNull()
    expect(fs.existsSync(path.join(s.addonsRoot, BUNDLE, 'package.json'))).toBe(true)
    expect(fs.readdirSync(path.join(s.addonsRoot, '@acme'))).toEqual(['addon-z-library'])
  })

  it('a second sweep finds nothing left to remove', async () => {
    const s = await site()
    await s.sweep(s.plan(() => BUNDLE))
    const again = s.plan(() => BUNDLE)
    expect(again.remove).toEqual([])
    expect(again.keep).toEqual([])
  })

  it('an unhealthy boot removes nothing', async () => {
    const s = await site()
    const plan = planSingleCopyCleanup({
      activeRoot: path.join(s.root, 'server-root', 'current'),
      closureResolvedFrom: path.join(s.root, 'server-root', 'current', 'node_modules', 'x'),
      bootHealthy: false,
      nodePathEntries: [],
      candidates: discoverSupersededPackages(readSupersededPackages(s.addonsRoot), {
        exists: (p) => fs.existsSync(p),
        readVersion: () => '0.1.5',
      }),
      servedBy: () => BUNDLE,
    })
    expect(plan.blocked).toBe(true)
    expect(plan.remove).toEqual([])
  })
})

describe('a node that scans package directories one by one', () => {
  it('skips the retired package and says why', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'superseded-scan-'))
    roots.push(root)
    writePackage(root, BUNDLE, '2.0.0', [LIBRARY, CONVERTER])
    writePackage(root, RETIRED, '0.1.5', [CONVERTER])
    const skipped: string[] = []

    const dirs = resolveAddonPackageDirs(root, [], {
      builtinIds: new Set(),
      onSkip: (name, reason) => skipped.push(`${name}: ${reason}`),
    })

    expect(dirs).toEqual([path.join(root, BUNDLE)])
    expect(skipped).toHaveLength(1)
    expect(skipped[0]).toContain(RETIRED)
    expect(skipped[0]).toContain('package-superseded')
  })

  it('a node that holds only the retired package still loads it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'superseded-scan-'))
    roots.push(root)
    writePackage(root, RETIRED, '0.1.5', [CONVERTER])
    const dirs = resolveAddonPackageDirs(root, [], { builtinIds: new Set(), onSkip: () => {} })
    expect(dirs).toEqual([path.join(root, RETIRED)])
  })
})
