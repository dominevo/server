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
import { describe, expect, it } from 'vitest'
import { CapabilityRegistry, LocalChildRegistry } from '@dominevo/server/system'
import type { LocalChannel, LocalTransportServer, RequestHandler } from '@dominevo/server/system'
import type { ChildNativeCapsChange, IScopedLogger } from '@dominevo/types'
import { CapabilityService } from '../core/capability/capability.service.js'
import { ConfigService } from '../core/config/config.service.js'
import { EventBusService } from '../core/events/event-bus.service.js'
import { LoggingService } from '../core/logging/logging.service.js'
import { MoleculerService } from '../core/moleculer/moleculer.service.js'
import { StreamProbeService } from '../core/streaming/stream-probe.service.js'

/** Test boundary: a Nest service stood in by the few members the code under test reads. */
function stubOf<T extends object>(ctor: { readonly prototype: T }, members: object): T {
  const instance: T = Object.create(ctor.prototype)
  for (const [key, value] of Object.entries(members)) {
    Object.defineProperty(instance, key, { value, writable: true, configurable: true })
  }
  return instance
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
  private closed: () => void = () => {}
  onClose(h: () => void): void {
    this.closed = h
  }
  close(): void {
    this.closed()
  }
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

const MANIFEST_APPLIED = 'UDS child registered — manifest applied'

/** A logger that keeps the messages it was given at info. */
function logger(said: string[] = []): IScopedLogger {
  const l: IScopedLogger = {
    info: (message) => {
      said.push(message)
    },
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
  readonly service: MoleculerService
  readonly changes: ChildNativeCapsChange[]
  readonly manifestsApplied: () => number
}

/** A real `MoleculerService` (constructor only, as the idempotency spec builds it) wired to a real child registry by its own method. */
async function world(): Promise<World> {
  const capabilities = new CapabilityRegistry(logger())
  capabilities.ready()
  const said: string[] = []
  const service = new MoleculerService(
    stubOf(EventBusService, {
      emit: () => undefined,
      subscribe: () => () => undefined,
      getRecent: () => [],
    }),
    stubOf(ConfigService, { get: () => undefined, getAddonConfig: () => ({}) }),
    stubOf(LoggingService, {
      createLogger: () => logger(said),
      writeFromWorker: () => undefined,
    }),
    stubOf(CapabilityService, { getRegistry: () => capabilities }),
    stubOf(StreamProbeService, {}),
  )
  const changes: ChildNativeCapsChange[] = []
  service.onChildNativeCapsChanged((change) => changes.push(change))

  const server = new Server()
  const registry = new LocalChildRegistry({ server })
  // The service's own wiring, the one `onModuleInit` hands its registry to:
  // nothing here subscribes to the registry on the service's behalf. It is
  // private, so it is reached by name, as production reaches it from inside.
  const wire: unknown = Reflect.get(service, 'wireChildRegistry')
  if (typeof wire !== 'function') throw new Error('MoleculerService.wireChildRegistry is gone')
  Reflect.apply(wire, service, [registry, logger()])
  Reflect.set(service, 'localChildRegistry', registry)
  await registry.start()
  return {
    server,
    service,
    changes,
    manifestsApplied: () => said.filter((message) => message === MANIFEST_APPLIED).length,
  }
}

const CHILD = 'provider-cam'
const NODE = `hub/${CHILD}`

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
      { nodeId: NODE, connection: `${NODE}#1`, added: [ref('camera-info')], removed: [] },
    ])
    expect(w.manifestsApplied()).toBe(1)

    await frame(channel, ['camera-info', 'ptz'])
    expect(w.changes[1]).toMatchObject({ nodeId: NODE, added: [ref('ptz')], removed: [] })
    await frame(channel, ['camera-info'])
    expect(w.changes[2]).toMatchObject({ nodeId: NODE, added: [], removed: [ref('ptz')] })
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
      nodeId: NODE,
      connection: `${NODE}#2`,
      added: [ref('camera-info')],
      removed: [],
    })
    // The same connection dropping a cap later IS one.
    await frame(second, [])
    expect(w.changes[2]?.removed).toEqual([ref('camera-info')])
  })

  it('a listener that throws stops neither the other listeners nor the frame from being applied', async () => {
    const w = await world()
    w.service.onChildNativeCapsChanged(() => {
      throw new Error('listener failed')
    })
    const later: ChildNativeCapsChange[] = []
    w.service.onChildNativeCapsChanged((change) => later.push(change))
    const channel = new Channel()
    w.server.accept(channel)
    await frame(channel, ['camera-info'])
    expect(later).toHaveLength(1)
    expect(w.manifestsApplied()).toBe(1)
  })

  it('childDeviceCaps answers what the live connection lists for a device, and nothing once it is gone', async () => {
    const w = await world()
    expect(w.service.childDeviceCaps(7)).toEqual([])
    const first = new Channel()
    w.server.accept(first)
    await frame(first, ['camera-info', 'ptz'])
    expect(w.service.childDeviceCaps(7)).toEqual([
      { nodeId: NODE, connection: `${NODE}#1`, caps: [ref('camera-info'), ref('ptz')] },
    ])
    expect(w.service.childDeviceCaps(8)).toEqual([])

    const second = new Channel()
    w.server.accept(second)
    await frame(second, ['camera-info'])
    expect(w.service.childDeviceCaps(7)).toEqual([
      { nodeId: NODE, connection: `${NODE}#2`, caps: [ref('camera-info')] },
    ])
    second.close()
    expect(w.service.childDeviceCaps(7)).toEqual([])
  })

  it('names the connection of each frame, and childConnectionOf answers the live one only', async () => {
    const w = await world()
    expect(w.service.childConnectionOf(NODE)).toBeNull()

    const first = new Channel()
    w.server.accept(first)
    await frame(first, ['camera-info', 'ptz'])
    await frame(first, ['camera-info'])
    const retracting = w.changes[1]?.connection
    expect(retracting).toBe(w.changes[0]?.connection)
    expect(w.service.childConnectionOf(NODE)).toBe(retracting)

    // The process is replaced: what the first connection retracted is no longer the live one's word.
    const second = new Channel()
    w.server.accept(second)
    await frame(second, ['camera-info'])
    expect(w.service.childConnectionOf(NODE)).toBe(w.changes[2]?.connection)
    expect(w.service.childConnectionOf(NODE)).not.toBe(retracting)

    second.close()
    expect(w.service.childConnectionOf(NODE)).toBeNull()
    // An agent's runner, or any node that is not a hub child, has no identity here.
    expect(w.service.childConnectionOf('agent-1/provider-cam')).toBeNull()
    expect(w.service.childConnectionOf('hub')).toBeNull()
  })
})
