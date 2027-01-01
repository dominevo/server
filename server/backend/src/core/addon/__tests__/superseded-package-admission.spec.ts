/**
 * A package whose addons an installed bundle of its scope took over (D1342) is
 * refused wherever it could come back in: an install, an update, an upload to
 * the hub. And the update of the bundle itself: its backup and the package it
 * replaces stay until the process of the moved addon said it started.
 */
import type { IScopedLogger } from '@dominevo/types'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hubUploadRefusal } from '../../../api/addon-upload.js'
import { readTarballManifest } from '../../../api/tarball-manifest.js'
import { execFileSync } from 'node:child_process'
import { ConfigService } from '../../config/config.service'
import { EventBusService } from '../../events/event-bus.service'
import { LoggingService } from '../../logging/logging.service'
import { AddonPackageService } from '../addon-package.service.js'
import { AddonRegistryService, type AddonsServedResult } from '../addon-registry.service.js'
import { NotificationServiceWrapper } from '../../notification/notification-wrapper.service'
import { ToastServiceWrapper } from '../../notification/toast-wrapper.service'

interface SweepCall {
  readonly served: readonly (string | null)[]
}
const sweeps = vi.hoisted(() => {
  const calls: SweepCall[] = []
  return { calls }
})
vi.mock('../../../single-copy-cleanup-runner.js', () => ({
  runSupersededPackageSweep: async (opts: { servedBy?: (addonId: string) => string | null }) => {
    sweeps.calls.push({ served: [opts.servedBy?.('converter') ?? null] })
    return { removed: [], failed: [], refused: false }
  },
}))

const BUNDLE = '@acme/addon-z-library'
const RETIRED = '@acme/addon-a-converter'

/** An instance of `ctor` carrying only `members` — the typed stand-in for a collaborator. */
function stubOf<T extends object>(ctor: { readonly prototype: T }, members: object): T {
  const instance: T = Object.create(ctor.prototype)
  for (const [key, value] of Object.entries(members)) {
    Object.defineProperty(instance, key, { value, writable: true, configurable: true })
  }
  return instance
}

function writePackage(addonsRoot: string, pkg: string, ids: readonly string[]): string {
  const dir = path.join(addonsRoot, pkg)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: pkg,
      version: '1.0.0',
      dominevo: { addons: ids.map((id) => ({ id, name: id, entry: `dist/${id}.js` })) },
    }),
  )
  return dir
}

interface World {
  readonly service: AddonPackageService
  readonly addonsRoot: string
  readonly clearBackup: ReturnType<typeof vi.fn<(name: string) => Promise<void>>>
  readonly waits: { packageName: string; addonIds: readonly string[] }[]
  readonly lines: { level: string; message: string }[]
  /** What the registry answers when asked whether the moved addons are served. */
  readonly registry: { served: AddonsServedResult }
}

let root: string
let savedAddonsDir: string | undefined

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'superseded-admission-'))
  savedAddonsDir = process.env.DOMINEVO_ADDONS_DIR
  process.env.DOMINEVO_ADDONS_DIR = path.join(root, 'addons')
  sweeps.calls.length = 0
})
afterEach(() => {
  if (savedAddonsDir === undefined) delete process.env.DOMINEVO_ADDONS_DIR
  else process.env.DOMINEVO_ADDONS_DIR = savedAddonsDir
  vi.unstubAllGlobals()
  fs.rmSync(root, { recursive: true, force: true })
})

function world(): World {
  const lines: { level: string; message: string }[] = []
  const write =
    (level: string): IScopedLogger['info'] =>
    (message) => {
      lines.push({ level, message })
    }
  const logger: IScopedLogger = {
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    debug: write('debug'),
    child: () => logger,
    withTags: () => logger,
  }
  const waits: { packageName: string; addonIds: readonly string[] }[] = []
  const answers: { served: AddonsServedResult } = { served: { kind: 'served' } }
  const clearBackup = vi.fn<(name: string) => Promise<void>>(async () => undefined)
  const registry = stubOf(AddonRegistryService, {
    restartPackage: async () => ({ kind: 'restarted', restarted: ['library'] }),
    awaitAddonsServedFrom: async (packageName: string, addonIds: readonly string[]) => {
      waits.push({ packageName, addonIds })
      return answers.served
    },
    servingPackageOf: () => BUNDLE,
  })
  const service = new AddonPackageService(
    stubOf(LoggingService, { createLogger: () => logger }),
    stubOf(EventBusService, { emit: () => undefined }),
    stubOf(ConfigService, { get: () => '' }),
    registry,
    stubOf(NotificationServiceWrapper, {}),
    stubOf(ToastServiceWrapper, {}),
  )
  Reflect.set(service, 'installer', { clearBackup })
  Reflect.set(service, 'reloadPackages', async () => undefined)
  return {
    service,
    addonsRoot: path.join(root, 'addons'),
    clearBackup,
    waits,
    lines,
    registry: answers,
  }
}

/** `confirmOrRetainBackup` is the step after the swap and the restart of an update. */
async function confirmUpdate(w: World, name: string): Promise<string | null> {
  const confirm: unknown = Reflect.get(w.service, 'confirmOrRetainBackup')
  if (typeof confirm !== 'function') throw new Error('the service confirms an update')
  const answer: unknown = await Reflect.apply(confirm, w.service, [name, '/backup'])
  if (answer !== null && typeof answer !== 'string') throw new Error('unexpected answer')
  return answer
}

describe('the update of a bundle that takes an addon over', () => {
  const bothOnDisk = (w: World): void => {
    writePackage(w.addonsRoot, BUNDLE, ['library', 'converter'])
    writePackage(w.addonsRoot, RETIRED, ['converter'])
  }

  it('keeps the backup and the old package while the process of the moved addon has not started it', async () => {
    const w = world()
    bothOnDisk(w)
    w.registry.served = { kind: 'not-served', addonIds: ['converter'] }

    expect(await confirmUpdate(w, BUNDLE)).toBeNull()

    expect(w.waits).toEqual([{ packageName: BUNDLE, addonIds: ['converter'] }])
    expect(w.clearBackup).not.toHaveBeenCalled()
    expect(sweeps.calls).toEqual([])
    expect(w.lines.filter((l) => l.level === 'warn').map((l) => l.message)).toEqual([
      expect.stringContaining('have not started yet'),
    ])
  })

  it('reports the update as failed, and keeps both, when the moved addon was not loaded from the new version', async () => {
    const w = world()
    bothOnDisk(w)
    w.registry.served = { kind: 'not-loaded', addonIds: ['converter'] }

    expect(await confirmUpdate(w, BUNDLE)).toMatch(/did not load converter/)

    expect(w.clearBackup).not.toHaveBeenCalled()
    expect(sweeps.calls).toEqual([])
    expect(w.lines.filter((l) => l.level === 'error')).toHaveLength(1)
  })

  it('clears the backup, then sweeps with the registry as the proof, once the moved addon is served', async () => {
    const w = world()
    bothOnDisk(w)

    expect(await confirmUpdate(w, BUNDLE)).toBeNull()

    expect(w.clearBackup).toHaveBeenCalledTimes(1)
    expect(sweeps.calls).toEqual([{ served: [BUNDLE] }])
  })

  it('an update that takes nothing over waits for nobody', async () => {
    const w = world()
    writePackage(w.addonsRoot, BUNDLE, ['library'])
    writePackage(w.addonsRoot, RETIRED, ['converter'])
    w.registry.served = { kind: 'not-served', addonIds: ['converter'] }

    expect(await confirmUpdate(w, BUNDLE)).toBeNull()

    expect(w.waits).toEqual([])
    expect(w.clearBackup).toHaveBeenCalledTimes(1)
  })
})

describe('the retired package is refused wherever it could come back', () => {
  /** The registry's version document of a package declaring `ids`. */
  const registryAnswers = (name: string, ids: readonly string[]): void => {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        name,
        version: '0.1.6',
        dominevo: { addons: ids.map((id) => ({ id, name: id, entry: `dist/${id}.js` })) },
      }),
    )
  }

  it.each([
    ['of another scope', '@acme/addon-z-library', '@acme/addon-a-converter'],
    ['of the first party', '@dominevo/addon-z-library', '@dominevo/addon-a-converter'],
  ])('an install of a package %s is refused by name, and nothing reaches the installer', async (_scope, bundle, retired) => {
    const w = world()
    writePackage(w.addonsRoot, bundle, ['library', 'converter'])
    registryAnswers(retired, ['converter'])
    const installFromNpm = vi.fn()
    Reflect.set(w.service, 'installer', { installFromNpm, addonsDir: w.addonsRoot })

    await expect(w.service.installFromNpm(retired)).rejects.toThrow(
      new RegExp(`${retired} is superseded by ${bundle} \\(package-superseded\\)`),
    )
    expect(installFromNpm).not.toHaveBeenCalled()
  })

  it('an install is not refused on a hub that holds no bundle', async () => {
    const w = world()
    registryAnswers(RETIRED, ['converter'])
    const installFromNpm = vi.fn(async () => ({ name: RETIRED, version: '0.1.6' }))
    Reflect.set(w.service, 'installer', { installFromNpm, addonsDir: w.addonsRoot })

    expect(await w.service.installFromNpm(RETIRED)).toEqual({ name: RETIRED, version: '0.1.6' })
  })

  it('an update of it is refused before anything is installed', async () => {
    const w = world()
    writePackage(w.addonsRoot, BUNDLE, ['library', 'converter'])
    writePackage(w.addonsRoot, RETIRED, ['converter'])
    registryAnswers(RETIRED, ['converter'])
    const applyUpdate = vi.fn()
    Reflect.set(w.service, 'installer', { applyUpdate, installFromNpm: applyUpdate })

    const result = await w.service.updatePackage(RETIRED)

    expect(result.success).toBe(false)
    expect(result.error).toContain(`${RETIRED} is superseded by ${BUNDLE} (package-superseded)`)
    expect(applyUpdate).not.toHaveBeenCalled()
  })

  /** An npm-packed archive of a package declaring `ids`. */
  const archiveOf = (name: string, ids: readonly string[]): Buffer => {
    const stage = fs.mkdtempSync(path.join(root, 'pack-'))
    writePackage(stage, 'package', ids)
    const manifestPath = path.join(stage, 'package', 'package.json')
    const manifest: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
    fs.writeFileSync(manifestPath, JSON.stringify({ ...Object(manifest), name }))
    const tgz = path.join(stage, 'p.tgz')
    execFileSync('tar', ['-czf', tgz, '-C', stage, 'package'])
    return fs.readFileSync(tgz)
  }

  it('an upload of it to the hub is refused from the ids its archive declares', () => {
    const w = world()
    writePackage(w.addonsRoot, BUNDLE, ['library', 'converter'])
    const manifest = readTarballManifest(archiveOf(RETIRED, ['converter']), 'p.tgz')
    if (manifest === null) throw new Error('the archive has a manifest')
    expect(manifest.addonIds).toEqual(['converter'])

    for (const target of [null, 'hub']) {
      expect(hubUploadRefusal(manifest, target, w.service)).toContain(
        `${RETIRED} is superseded by ${BUNDLE} (package-superseded)`,
      )
    }
    // An agent holds its own packages: the hub's do not judge what is sent there.
    expect(hubUploadRefusal(manifest, 'agent-a', w.service)).toBeNull()
  })

  it('an upload of the bundle itself, and of a package nothing superseded, passes', () => {
    const w = world()
    writePackage(w.addonsRoot, BUNDLE, ['library', 'converter'])
    writePackage(w.addonsRoot, RETIRED, ['converter'])
    const bundle = readTarballManifest(archiveOf(BUNDLE, ['library', 'converter']), 'p.tgz')
    const other = readTarballManifest(archiveOf('@acme/addon-other', ['other']), 'p.tgz')
    if (bundle === null || other === null) throw new Error('the archives have a manifest')

    expect(hubUploadRefusal(bundle, null, w.service)).toBeNull()
    expect(hubUploadRefusal(other, null, w.service)).toBeNull()
  })
})
