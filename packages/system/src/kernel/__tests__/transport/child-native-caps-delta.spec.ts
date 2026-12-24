/**
 * planning#1510: what a register frame changed in a child's DEVICE caps,
 * computed in the registry that already holds the descriptors, against the
 * previous frame of the same connection only.
 */
import { describe, expect, it } from 'vitest'
import {
  type ChildCapDescriptor,
  childNativeCapsDelta,
  type RegisteredChild,
} from '../../transport/child-cap-protocol.js'
import { LocalChildRegistry } from '../../transport/local-child-registry.js'
import type {
  LocalChannel,
  LocalTransportServer,
  RequestHandler,
} from '../../transport/local-transport.js'

const cap = (capName: string, deviceId?: number, addonId?: string): ChildCapDescriptor => ({
  capName,
  mode: 'singleton',
  ...(deviceId !== undefined ? { deviceId } : {}),
  ...(addonId !== undefined ? { addonId } : {}),
})

describe('childNativeCapsDelta', () => {
  it('a first frame adds every device cap and removes nothing', () => {
    expect(childNativeCapsDelta('child', null, [cap('device-provider'), cap('ptz', 7)])).toEqual({
      added: [{ deviceId: 7, capName: 'ptz', addonId: 'child' }],
      removed: [],
    })
  })

  it('names what a later frame added and what it no longer lists', () => {
    const delta = childNativeCapsDelta(
      'child',
      [cap('ptz', 7), cap('reboot', 7)],
      [cap('reboot', 7), cap('ptz', 8)],
    )
    expect(delta).toEqual({
      added: [{ deviceId: 8, capName: 'ptz', addonId: 'child' }],
      removed: [{ deviceId: 7, capName: 'ptz', addonId: 'child' }],
    })
  })

  it('a system cap is never part of it', () => {
    expect(childNativeCapsDelta('child', [cap('storage')], [cap('logs')])).toEqual({
      added: [],
      removed: [],
    })
  })

  it('a grouped runner keeps its addons apart, and a descriptor without one is the child itself', () => {
    const delta = childNativeCapsDelta(
      'group',
      [cap('ptz', 7, 'a')],
      [cap('ptz', 7, 'b'), cap('ptz', 9)],
    )
    expect(delta.added).toEqual([
      { deviceId: 7, capName: 'ptz', addonId: 'b' },
      { deviceId: 9, capName: 'ptz', addonId: 'group' },
    ])
    expect(delta.removed).toEqual([{ deviceId: 7, capName: 'ptz', addonId: 'a' }])
  })
})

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

describe('LocalChildRegistry hands the change over with each register frame', () => {
  it('compares against the same connection only: a new connection starts from nothing', async () => {
    const server = new Server()
    const registry = new LocalChildRegistry({ server })
    const seen: RegisteredChild[] = []
    registry.onChildRegistered((child) => seen.push(child))
    await registry.start()
    const send = (channel: Channel, caps: readonly ChildCapDescriptor[]): Promise<unknown> =>
      channel.handler({ kind: 'register', childId: 'child', caps, rawForward: true })

    const first = new Channel()
    server.accept(first)
    await send(first, [cap('ptz', 7), cap('reboot', 7)])
    await send(first, [cap('reboot', 7)])
    const second = new Channel()
    server.accept(second)
    await send(second, [cap('siren', 7)])

    expect(seen.map((child) => child.nativeCapsDelta)).toEqual([
      {
        added: [
          { deviceId: 7, capName: 'ptz', addonId: 'child' },
          { deviceId: 7, capName: 'reboot', addonId: 'child' },
        ],
        removed: [],
      },
      { added: [], removed: [{ deviceId: 7, capName: 'ptz', addonId: 'child' }] },
      { added: [{ deviceId: 7, capName: 'siren', addonId: 'child' }], removed: [] },
    ])
    expect(seen.map((child) => child.incarnation)).toEqual([1, 1, 2])
  })
  it('a late frame of a replaced connection says nothing and leaves the successor its baseline', async () => {
    const server = new Server()
    const registry = new LocalChildRegistry({ server })
    const seen: RegisteredChild[] = []
    registry.onChildRegistered((child) => seen.push(child))
    await registry.start()
    const send = (channel: Channel, caps: readonly ChildCapDescriptor[]): Promise<unknown> =>
      channel.handler({ kind: 'register', childId: 'child', caps, rawForward: true })

    const old = new Channel()
    server.accept(old)
    await send(old, [cap('ptz', 7), cap('reboot', 7)])
    const successor = new Channel()
    server.accept(successor)
    await send(successor, [cap('ptz', 7), cap('reboot', 7)])
    // The old process, still stopping, sheds a cap the successor serves.
    await send(old, [cap('reboot', 7)])
    await send(successor, [cap('ptz', 7)])

    expect(seen.map((child) => child.nativeCapsDelta).slice(2)).toEqual([
      undefined,
      { added: [], removed: [{ deviceId: 7, capName: 'reboot', addonId: 'child' }] },
    ])
  })
})
