import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { AddonInstaller } from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfigService } from '../../config/config.service'
import { EventBusService } from '../../events/event-bus.service'
import { LoggingService } from '../../logging/logging.service'
import { NotificationServiceWrapper } from '../../notification/notification-wrapper.service'
import { ToastServiceWrapper } from '../../notification/toast-wrapper.service'
import { AddonPackageService } from '../addon-package.service.js'
import { AddonRegistryService } from '../addon-registry.service.js'

vi.mock('../../lifecycle/lifecycle-runner.singleton.js', () => ({
  getLifecycleRunner: () => ({ startJob: vi.fn() }),
}))

/**
 * Planning#868: an addon is any package that declares `dominevo.addons[]`,
 * whatever its npm scope. The registry manifest is what proves it.
 */

function stubOf<T extends object>(ctor: { readonly prototype: T }, members: object): T {
  const instance: T = Object.create(ctor.prototype)
  for (const [key, value] of Object.entries(members)) {
    Object.defineProperty(instance, key, {
      value,
      writable: true,
      configurable: true,
    })
  }
  return instance
}

function logger(): IScopedLogger {
  const noop = (): void => {}
  const sink: IScopedLogger = {
    info: noop,
    warn: noop,
    error: noop,
    debug: noop,
    child: () => sink,
    withTags: () => sink,
  }
  return sink
}

function build(): AddonPackageService {
  const noop = (): void => {}
  return new AddonPackageService(
    stubOf(LoggingService, { createLogger: () => logger() }),
    stubOf(EventBusService, { emit: noop }),
    stubOf(ConfigService, { emit: noop }),
    stubOf(AddonRegistryService, { emit: noop }),
    stubOf(NotificationServiceWrapper, { emit: noop }),
    stubOf(ToastServiceWrapper, { emit: noop }),
    undefined,
    () => '1.0.0',
  )
}

const NAME = '@apocaliss92/addon-series-scraper'

function registryDoc(manifest: object): typeof fetch {
  return async () =>
    new Response(JSON.stringify({ name: NAME, version: '0.4.0', ...manifest }), { status: 200 })
}

const AS_ADDON = { dominevo: { addons: [{ id: 'series-scraper' }] } }

describe('addon packages from any npm scope (planning#868)', () => {
  // build() eagerly creates a real AddonInstaller on the addons dir; keep that
  // dir inside a temp root so nothing in this file touches the working tree.
  const previousAddonsDir = process.env.DOMINEVO_ADDONS_DIR
  let addonsRoot: string
  beforeEach(() => {
    addonsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'any-scope-addons-'))
    process.env.DOMINEVO_ADDONS_DIR = path.join(addonsRoot, 'addons')
  })
  afterEach(() => {
    vi.restoreAllMocks()
    if (previousAddonsDir === undefined) delete process.env.DOMINEVO_ADDONS_DIR
    else process.env.DOMINEVO_ADDONS_DIR = previousAddonsDir
    fs.rmSync(addonsRoot, { recursive: true, force: true })
  })

  it('the update sweep offers an update for a non-@dominevo addon', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc(AS_ADDON))
    const updates = await build().checkUpdatesForInstalled({
      packages: [{ name: NAME, version: '0.3.0' }],
      complete: true,
    })
    expect(updates).toHaveLength(1)
    expect(updates[0]?.latestVersion).toBe('0.4.0')
  })

  it('installFromNpm refuses a non-@dominevo package whose manifest declares no addons', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc({}))
    await expect(build().installFromNpm('@other/addon-x')).rejects.toThrow(/dominevo\.addons/)
  })

  it('installFromNpm refuses an empty dominevo.addons[]', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc({ dominevo: { addons: [] } }))
    await expect(build().installFromNpm('@other/addon-x')).rejects.toThrow(/dominevo\.addons/)
  })

  it('installFromNpm accepts one that declares addons (it gets past the admission gate)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc(AS_ADDON))
    // The installer is stubbed (no npm, no network): reaching it IS passing the gate.
    const install = vi
      .spyOn(AddonInstaller.prototype, 'installFromNpm')
      .mockResolvedValue({ name: NAME, version: '0.4.0' })
    await expect(build().installFromNpm(NAME)).resolves.toEqual({ name: NAME, version: '0.4.0' })
    expect(install).toHaveBeenCalledWith(NAME, undefined)
  })

  it('installFromNpm refuses when the registry manifest cannot be read, never a pass', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('x', { status: 503 }))
    await expect(build().installFromNpm('@other/addon-x')).rejects.toThrow(/could not be read/)
  })

  it('updatePackage refuses a target version that stopped declaring addons', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc({}))
    const result = await build().updatePackage(NAME, '0.4.0')
    expect(result.success).toBe(false)
    expect(result.error).toContain('dominevo.addons')
  })

  it('a package name that could escape the addons dir is refused', async () => {
    const result = await build().updatePackage('../evil', '1.0.0')
    expect(result.success).toBe(false)
    expect(result.error).toContain('not a valid npm package name')
  })

  it('an unscoped name is refused with its own typed reason, before any registry call', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc(AS_ADDON))
    await expect(build().installFromNpm('addon-foo')).rejects.toThrow(/not scoped/)
    expect(fetched).not.toHaveBeenCalled()
  })

  it('the framework tier stays refused', async () => {
    const result = await build().updatePackage('@dominevo/server', '9.9.9')
    expect(result.success).toBe(false)
    expect(result.error).toContain('applyServerUpdate')
  })

  describe('the auto-update sweep keys its per-addon override by addon id', () => {
    let root: string
    const previousData = process.env.DOMINEVO_DATA

    function installedAt(name: string): { name: string; version: string; dir: string } {
      const dir = path.join(root, 'addons', name)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({ name, version: '0.3.0', ...AS_ADDON }),
      )
      return { name, version: '0.3.0', dir }
    }

    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-update-key-'))
      process.env.DOMINEVO_DATA = root
    })
    afterEach(() => {
      if (previousData === undefined) delete process.env.DOMINEVO_DATA
      else process.env.DOMINEVO_DATA = previousData
      fs.rmSync(root, { recursive: true, force: true })
    })

    async function sweepFetches(override: 'off' | undefined): Promise<number> {
      const svc = build()
      vi.spyOn(svc, 'scheduleAutoUpdate').mockImplementation(() => {})
      await svc.setAddonAutoUpdate('series-scraper', override ?? 'inherit')
      await svc.setAutoUpdateSettings('latest')
      vi.spyOn(svc, 'listInstalled').mockReturnValue([installedAt(NAME)])
      const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc(AS_ADDON))
      await svc.runAutoUpdate()
      return fetched.mock.calls.length
    }

    it('honours an `off` override on a non-@dominevo addon', async () => {
      expect(await sweepFetches('off')).toBe(0)
    })

    it('keeps a @dominevo package keyed by its name suffix, not by the id it declares', async () => {
      const svc = build()
      vi.spyOn(svc, 'scheduleAutoUpdate').mockImplementation(() => {})
      // The package declares `series-scraper`, but its first-party key is `camera`.
      await svc.setAddonAutoUpdate('camera', 'off')
      await svc.setAutoUpdateSettings('latest')
      const dir = path.join(root, 'addons', '@dominevo', 'addon-camera')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({ name: '@dominevo/addon-camera', ...AS_ADDON }),
      )
      vi.spyOn(svc, 'listInstalled').mockReturnValue([
        { name: '@dominevo/addon-camera', version: '0.3.0', dir },
      ])
      const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc(AS_ADDON))
      await svc.runAutoUpdate()
      expect(fetched).not.toHaveBeenCalled()
    })

    it('still sweeps that addon when no override is set', async () => {
      expect(await sweepFetches(undefined)).toBeGreaterThan(0)
    })
  })

  it('SECURITY: no door of the service takes a version that is no version and no tag', async () => {
    const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc(AS_ADDON))
    for (const version of ['npm:other@1.0.0', 'https://example.com/x.tgz', '../x', '>=1']) {
      await expect(build().installFromNpm(NAME, version)).rejects.toThrow(/not a version/)
      await expect(build().packPackage(NAME, version)).rejects.toThrow(/not a version/)
      await expect(build().updatePackage(NAME, version)).resolves.toMatchObject({
        success: false,
        error: expect.stringContaining('not a version'),
      })
    }
    expect(asked).not.toHaveBeenCalled()
  })
})
