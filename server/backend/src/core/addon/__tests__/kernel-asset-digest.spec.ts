/**
 * D1297: the `apps` aggregator reads digests through `ctx.kernel.addonAssetDigest`. Without the
 * injection the hook is `undefined` and every app is listed without a digest. The context is the
 * real one `buildAddonContext` returns; only the Nest services behind it are stood in.
 */
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CapabilityService } from '../../capability/capability.service'
import { ConfigService } from '../../config/config.service'
import { EventBusService } from '../../events/event-bus.service'
import { LoggingService } from '../../logging/logging.service'
import { MoleculerService } from '../../moleculer/moleculer.service'
import { StorageService } from '../../storage/storage.service'
import { StreamProbeService } from '../../streaming/stream-probe.service'
import { AddonRegistryService } from '../addon-registry.service.js'

/** Test boundary: a Nest service stood in by the few members the code under test reads. */
function stubOf<T extends object>(ctor: { readonly prototype: T }, members: object): T {
  const instance: T = Object.create(ctor.prototype)
  for (const [key, value] of Object.entries(members)) {
    Object.defineProperty(instance, key, { value, writable: true, configurable: true })
  }
  return instance
}

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    child: () => l,
    withTags: () => l,
  }
  return l
}

const ASSET = 'dist/rn-app/index.native.js'

describe('the kernel services of an addon context: asset digests (D1297)', () => {
  let pkg: string
  beforeEach(() => {
    pkg = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kernel-asset-digest-')))
    fs.mkdirSync(path.join(pkg, 'dist', 'rn-app'), { recursive: true })
    fs.writeFileSync(path.join(pkg, ASSET), 'bundle')
  })
  afterEach(() => {
    fs.rmSync(pkg, { recursive: true, force: true })
  })

  it('read the file the asset route serves, from the memo that route uses', async () => {
    const registry = new AddonRegistryService(
      stubOf(LoggingService, { createLogger: logger }),
      stubOf(EventBusService, { emit: () => undefined, subscribe: () => () => undefined }),
      stubOf(ConfigService, { get: () => undefined, createSettingsView: () => ({}) }),
      stubOf(StorageService, {}),
      stubOf(CapabilityService, { setRegistry: () => undefined }),
      stubOf(MoleculerService, {
        broker: { nodeID: 'hub', call: async () => undefined },
        childRegistry: {},
        setRunnerIdResolver: () => undefined,
      }),
      stubOf(StreamProbeService, {}),
    )
    const entries: Map<string, unknown> = Reflect.get(registry, 'addonEntries')
    entries.set('apps-aggregator', {
      addon: { manifest: { id: 'apps-aggregator', name: 'apps-aggregator' } },
      initialized: true,
      source: 'builtin',
    })
    entries.set('demo', { packageName: 'demo', addonDir: pkg })
    const asked: string[] = []
    const digestOf = registry.assetDigests.digestOf.bind(registry.assetDigests)
    registry.assetDigests.digestOf = (file) => {
      asked.push(file)
      return digestOf(file)
    }

    const context = await registry.buildAddonContext('apps-aggregator')
    const file = context?.kernel.addonAssetFile?.('demo', ASSET)
    if (typeof file !== 'string') throw new Error('the asset was not resolved')

    expect(await context?.kernel.addonAssetDigest?.(file)).toEqual({
      sha256: createHash('sha256').update('bundle').digest('hex'),
      bytes: 6,
    })
    expect(asked).toEqual([path.join(pkg, ASSET)])
  })
})
