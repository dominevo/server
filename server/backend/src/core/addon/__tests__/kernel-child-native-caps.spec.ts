/**
 * planning#1510: the kernel services an addon context is built with carry the
 * hub's child-frame feed. device-manager reads it as
 * `ctx.kernel.onChildNativeCapsChanged`; without the injection the hook is
 * `undefined`, the optional call is skipped in silence, and a device's stored
 * features hang on telemetry events again.
 *
 * The context is the real one `buildAddonContext` returns (the same
 * `initialize()` receives); only the Nest services behind it are stood in.
 */
import type { ChildNativeCapsListener, IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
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

describe('the kernel services of an addon context (planning#1510)', () => {
  it('hand the hub child-frame feed of the moleculer service to the addon', async () => {
    const subscribed: ChildNativeCapsListener[] = []
    const unsubscribe = (): void => undefined
    const registry = new AddonRegistryService(
      stubOf(LoggingService, { createLogger: logger }),
      stubOf(EventBusService, { emit: () => undefined, subscribe: () => () => undefined }),
      stubOf(ConfigService, {
        get: () => undefined,
        createSettingsView: () => ({}),
      }),
      stubOf(StorageService, {}),
      stubOf(CapabilityService, { setRegistry: () => undefined }),
      stubOf(MoleculerService, {
        broker: { nodeID: 'hub', call: async () => undefined },
        childRegistry: {},
        setRunnerIdResolver: () => undefined,
        onChildNativeCapsChanged: (listener: ChildNativeCapsListener) => {
          subscribed.push(listener)
          return unsubscribe
        },
        childDeviceCaps: (deviceId: number) => [
          { nodeId: 'hub/cam', connection: `hub/cam#${deviceId}`, caps: [] },
        ],
      }),
      stubOf(StreamProbeService, {}),
    )
    const entries: Map<string, unknown> = Reflect.get(registry, 'addonEntries')
    entries.set('device-manager', {
      addon: { manifest: { id: 'device-manager', name: 'device-manager' } },
      initialized: true,
      source: 'builtin',
    })

    const context = await registry.buildAddonContext('device-manager')
    const listener: ChildNativeCapsListener = () => undefined
    const stop = context?.kernel.onChildNativeCapsChanged?.(listener)

    expect(subscribed).toEqual([listener])
    expect(stop).toBe(unsubscribe)
    // What a child lists for a device: without it a switch-off is never known to have no native.
    expect(context?.kernel.childDeviceCaps?.(7)).toEqual([
      { nodeId: 'hub/cam', connection: 'hub/cam#7', caps: [] },
    ])
  })
})
