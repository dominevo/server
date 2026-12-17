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

const closure = vi.hoisted(() => ({ dir: null as string | null }))
vi.mock('../package-dir-utils.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../package-dir-utils.js')>()),
  resolveBuiltinsDir: () => closure.dir,
}))

vi.mock('../../lifecycle/lifecycle-runner.singleton.js', () => ({
  getLifecycleRunner: () => ({ startJob: vi.fn() }),
}))

/** planning#1330 S0: a package folded into the closure is refused by install AND update. */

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
  const registry = stubOf(AddonRegistryService, {})
  return new AddonPackageService(
    stubOf(LoggingService, { createLogger: () => logger() }),
    stubOf(EventBusService, { emit: noop }),
    stubOf(ConfigService, { emit: noop }),
    registry,
    stubOf(NotificationServiceWrapper, { emit: noop }),
    stubOf(ToastServiceWrapper, { emit: noop }),
    undefined,
    () => '1.0.0',
  )
}

function registryDoc(name: string, addonId: string): typeof fetch {
  return async () =>
    new Response(
      JSON.stringify({
        name,
        version: '1.0.0',
        dominevo: { addons: [{ id: addonId }] },
      }),
      { status: 200 },
    )
}

describe('a package folded into the closure is refused by install and update', () => {
  const previous = process.env.DOMINEVO_ADDONS_DIR
  let root: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'folded-refusal-'))
    process.env.DOMINEVO_ADDONS_DIR = path.join(root, 'addons')
    closure.dir = path.join(root, 'closure')
    fs.mkdirSync(closure.dir, { recursive: true })
    fs.writeFileSync(
      path.join(closure.dir, 'package.json'),
      JSON.stringify({ name: '@dominevo/server', dominevo: { addons: [{ id: 'terminal' }] } }),
    )
  })
  afterEach(() => {
    vi.restoreAllMocks()
    if (previous === undefined) delete process.env.DOMINEVO_ADDONS_DIR
    else process.env.DOMINEVO_ADDONS_DIR = previous
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('installFromNpm refuses it and never reaches the installer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      registryDoc('@dominevo/addon-terminal', 'terminal'),
    )
    const install = vi.spyOn(AddonInstaller.prototype, 'installFromNpm')
    await expect(build().installFromNpm('@dominevo/addon-terminal')).rejects.toThrow(/folded/)
    expect(install).not.toHaveBeenCalled()
  })

  it('updatePackage refuses it with the typed reason', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      registryDoc('@dominevo/addon-terminal', 'terminal'),
    )
    const result = await build().updatePackage('@dominevo/addon-terminal')
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/package-folded-into-closure/)
  })

  it('a first-party package declaring an id the closure does not own is not refused as folded', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(registryDoc('@dominevo/addon-other', 'other'))
    vi.spyOn(AddonInstaller.prototype, 'installFromNpm').mockResolvedValue({
      name: '@dominevo/addon-other',
      version: '1.0.0',
    })
    await expect(build().installFromNpm('@dominevo/addon-other')).resolves.toBeDefined()
  })

  it('an unreadable closure refuses nothing but says so', async () => {
    closure.dir = null
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      registryDoc('@dominevo/addon-terminal', 'terminal'),
    )
    vi.spyOn(AddonInstaller.prototype, 'installFromNpm').mockResolvedValue({
      name: '@dominevo/addon-terminal',
      version: '1.0.0',
    })
    const warn = vi.fn()
    const svc = build()
    Object.defineProperty(svc, 'logger', { value: { ...logger(), warn }, configurable: true })
    await svc.installFromNpm('@dominevo/addon-terminal')
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/could not be read/), expect.anything())
  })
})
