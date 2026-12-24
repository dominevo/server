/**
 * planning#1510: what a hub child's register frame changed in its device caps
 * reaches the kernel hook, through the real path:
 *
 *   register frame → `LocalChildRegistry` (computes the change against the
 *   previous frame of the same connection) → `MoleculerService`'s frame
 *   handler → `onChildNativeCapsChanged` listeners
 *
 * and it does so BEFORE the manifest gate: the manifest carries no device cap,
 * so a frame that only adds or drops one is "unchanged" to the gate and is
 * never applied to the node registry.
 */
import { describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry, LocalChildRegistry } from '@dominevo/server/system'
import type {
  LocalChannel,
  LocalTransportServer,
  RegisterNodeParams,
  RequestHandler,
} from '@dominevo/server/system'
import type { ChildNativeCapsChange, IScopedLogger, SystemEvent } from '@dominevo/types'
import { MoleculerService } from '../core/moleculer/moleculer.service.js'
import type { EventBusService } from '../core/events/event-bus.service.js'
import type { ConfigService } from '../core/config/config.service.js'
import type { LoggingService } from '../core/logging/logging.service.js'
import type { CapabilityService } from '../core/capability/capability.service.js'
import type { StreamProbeService } from '../core/streaming/stream-probe.service.js'

/** The service's private wiring of its child registry and its registration entrypoint, as production calls them. */
interface FrameDriver {
  wireChildRegistry: (registry: LocalChildRegistry, logger: IScopedLogger) => void
  onRegisterNode: (params: RegisterNodeParams, owner?: string) => void
  onChildNativeCapsChanged: MoleculerService['onChildNativeCapsChanged']
}

class Channel implements LocalChannel {
  handler: RequestHandler = async () => undefined
  async request(): Promise<unknown> {
    return undefined
  }
  emit(): void {}
  onRequest(h: RequestHandler): void {
    this.handler = h
  }
  onEvent(): void {}
  onClose(): void {}
  close(): void {}
}

class Server implements LocalTransportServer {
  private handler: ((c: LocalChannel) => void) | null = null
  async listen(): Promise<void> {}
  onConnection(h: (c: LocalChannel) => void): void {
    this.handler = h
  }
  async close(): Promise<void> {}
  accept(channel: LocalChannel): void {
    this.handler?.(channel)
  }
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

interface World {
  readonly server: Server
  readonly changes: ChildNativeCapsChange[]
  readonly manifestsApplied: () => number
  readonly listen: FrameDriver['onChildNativeCapsChanged']
}

/** A real `MoleculerService` (constructor only, as the idempotency spec builds it) wired to a real child registry by its own method. */
async function world(): Promise<World> {
  const capabilities = new CapabilityRegistry(logger())
  capabilities.ready()
  // Test boundary: the Nest services are stood in by the few members the constructor reads.
  const service = new MoleculerService(
    {
      emit: (_event: SystemEvent) => undefined,
      subscribe: () => () => undefined,
      getRecent: () => [],
    } as unknown as EventBusService,
    { get: () => undefined, getAddonConfig: () => ({}) } as unknown as ConfigService,
    { createLogger: logger, writeFromWorker: () => undefined } as unknown as LoggingService,
    { getRegistry: () => capabilities } as unknown as CapabilityService,
    {} as unknown as StreamProbeService,
  )
  const driver = service as unknown as FrameDriver
  const applied = vi.spyOn(driver, 'onRegisterNode')
  const changes: ChildNativeCapsChange[] = []
  driver.onChildNativeCapsChanged((change) => changes.push(change))

  const server = new Server()
  const registry = new LocalChildRegistry({ server })
  // The service's own wiring, the one `onModuleInit` hands its registry to:
  // nothing here subscribes to the registry on the service's behalf.
  driver.wireChildRegistry(registry, logger())
  await registry.start()
  return {
    server,
    changes,
    manifestsApplied: () => applied.mock.calls.length,
    listen: (listener) => driver.onChildNativeCapsChanged(listener),
  }
}

const CHILD = 'provider-cam'

async function frame(channel: Channel, deviceCaps: readonly string[]): Promise<void> {
  await channel.handler({
    kind: 'register',
    childId: CHILD,
    caps: [
      { capName: 'device-provider', mode: 'singleton' },
      ...deviceCaps.map((capName) => ({ capName, mode: 'singleton', deviceId: 7, addonId: CHILD })),
    ],
    rawForward: true,
  })
}

const ref = (capName: string): ChildNativeCapsChange['added'][number] => ({
  deviceId: 7,
  capName,
  addonId: CHILD,
})

describe('a hub child register frame announces its device-cap change (planning#1510)', () => {
  it('a native-only updateCaps is announced although the manifest gate skips the frame', async () => {
    const w = await world()
    const channel = new Channel()
    w.server.accept(channel)

    await frame(channel, ['camera-info'])
    expect(w.changes).toEqual([
      { nodeId: `hub/${CHILD}`, added: [ref('camera-info')], removed: [] },
    ])
    expect(w.manifestsApplied()).toBe(1)

    await frame(channel, ['camera-info', 'ptz'])
    expect(w.changes[1]).toEqual({ nodeId: `hub/${CHILD}`, added: [ref('ptz')], removed: [] })
    await frame(channel, ['camera-info'])
    expect(w.changes[2]).toEqual({ nodeId: `hub/${CHILD}`, added: [], removed: [ref('ptz')] })
    // Neither frame changed the manifest: the gate skipped both.
    expect(w.manifestsApplied()).toBe(1)
  })

  it('a frame that changes no device cap announces nothing', async () => {
    const w = await world()
    const channel = new Channel()
    w.server.accept(channel)
    await frame(channel, ['camera-info'])
    await frame(channel, ['camera-info'])
    expect(w.changes).toHaveLength(1)
  })

  it('the first frame of a new connection removes nothing: a restart is not a retraction', async () => {
    const w = await world()
    const first = new Channel()
    w.server.accept(first)
    await frame(first, ['camera-info', 'ptz'])

    const second = new Channel()
    w.server.accept(second)
    await frame(second, ['camera-info'])
    expect(w.changes[1]).toEqual({
      nodeId: `hub/${CHILD}`,
      added: [ref('camera-info')],
      removed: [],
    })
    // The same connection dropping a cap later IS one.
    await frame(second, [])
    expect(w.changes[2]?.removed).toEqual([ref('camera-info')])
  })

  it('a listener that throws stops neither the other listeners nor the frame from being applied', async () => {
    const w = await world()
    w.listen(() => {
      throw new Error('listener failed')
    })
    const later: ChildNativeCapsChange[] = []
    w.listen((change) => later.push(change))
    const channel = new Channel()
    w.server.accept(channel)
    await frame(channel, ['camera-info'])
    expect(later).toHaveLength(1)
    expect(w.manifestsApplied()).toBe(1)
  })
})
