import { describe, expect, it, vi } from 'vitest'
import { Z2mManagement } from '../z2m-actions.js'
import { Z2mHub } from '../z2m-hub.js'
import { z2mNetworkSource } from '../z2m-mesh-page-actions.js'
import { dominevoDevicesOf, type PersistedRow, Z2mNodeRemoval } from '../z2m-remove.js'
import { bridgeDevicesPayload, bridgeInfoPayload } from './fixtures/z2m-fixtures.js'
import { FakeNet, type LogLine, ManualTimers, recordingLogger } from './fakes.js'

const DOOR = '0x00158d0001a2b3c4'
const STABLE = `provider-zigbee-z2m:z2m-1:${DOOR}`
const GATEWAY = 1
const DEVICE = 6227
const FIRMWARE = 6298

const ADOPTED: readonly PersistedRow[] = [
  { id: DEVICE, stableId: STABLE },
  { id: FIRMWARE, stableId: `${STABLE}-update` },
  { id: 50, stableId: `provider-zigbee-z2m:z2m-2:${DOOR}` },
]

function harness(rows: readonly PersistedRow[] = ADOPTED) {
  const net = new FakeNet()
  const hub = new Z2mHub()
  const lines: LogLine[] = []
  const logger = recordingLogger(lines)
  hub.connect(
    'z2m-1',
    { host: 'z2m.lan', port: 8080, tls: false, token: null },
    recordingLogger(),
    { factory: net.factory, timers: new ManualTimers() },
  )
  net.last.open()
  net.last.push('bridge/info', bridgeInfoPayload)
  net.last.push('bridge/devices', bridgeDevicesPayload)
  hub.bindDevice('z2m-1', bridgeInfoPayload.coordinator.ieee_address, GATEWAY)
  hub.bindDevice('z2m-1', DOOR, DEVICE)
  // The firmware child binds the same address after its parent, so the hub names the child.
  hub.bindDevice('z2m-1', DOOR, FIRMWARE)
  const listPersisted = vi.fn(async () => rows)
  const remove = vi.fn(async (_deviceId: number): Promise<void> => {})
  const removal = new Z2mNodeRemoval(hub, logger, dominevoDevicesOf({ listPersisted, remove }))
  const page = z2mNetworkSource(hub, 'z2m-1', removal)
  const management = new Z2mManagement(hub, logger, removal)
  const sent = () =>
    net.last.sentEnvelopes().filter((e) => e.topic === 'bridge/request/device/remove')
  const answer = async (error?: string): Promise<void> => {
    const before = answered
    await vi.waitFor(() => expect(sent().length).toBeGreaterThan(before))
    answered = sent().length
    net.last.push('bridge/response/device/remove', {
      data: {},
      status: error === undefined ? 'ok' : 'error',
      ...(error === undefined ? {} : { error }),
      transaction: sent().at(-1)?.payload['transaction'],
    })
  }
  let answered = 0
  /** The server publishes its table without the door. */
  const unlist = (): void =>
    net.last.push(
      'bridge/devices',
      bridgeDevicesPayload.filter((d) => d.ieee_address !== DOOR),
    )
  const logged = () => lines.map((l) => [l.level, l.message, l.extras])
  return { net, page, management, sent, answer, unlist, listPersisted, remove, lines, logged }
}

type Harness = ReturnType<typeof harness>

/** Both ways in, reduced to one shape: the error text, or null when all went well. */
const PATHS: ReadonlyArray<{
  readonly name: string
  readonly run: (h: Harness, force?: boolean) => Promise<string | null>
}> = [
  {
    name: 'the network page',
    run: async (h, force = false) => (await h.page.remove(DOOR, force, false)).error ?? null,
  },
  {
    name: 'the admin action',
    run: (h, force = false) =>
      h.management.removeDevice({ device: DOOR, force }).then(
        () => null,
        (err: unknown) => (err instanceof Error ? err.message : String(err)),
      ),
  },
]

describe.each(PATHS)('removing a Zigbee device through $name', ({ run }) => {
  it('an accepted removal deletes the Dominevo device itself, not its firmware child', async () => {
    const h = harness()
    const done = run(h)
    await h.answer()
    expect(await done).toBeNull()
    expect(h.remove.mock.calls).toEqual([[DEVICE]])
  })

  it('logs asked, accepted and deleted against the device', async () => {
    const h = harness()
    const done = run(h)
    await h.answer()
    await done
    const tags = { deviceId: DEVICE }
    expect(h.logged()).toEqual([
      ['info', 'zigbee2mqtt: removal asked', expect.objectContaining({ tags })],
      ['info', 'zigbee2mqtt: removal accepted', expect.objectContaining({ tags })],
      ['info', 'zigbee2mqtt: device deleted in Dominevo', expect.objectContaining({ tags })],
    ])
  })

  it('a refused removal deletes nothing and logs the reason', async () => {
    const h = harness()
    const done = run(h)
    await h.answer('device did not answer')
    expect(await done).toBe('device did not answer')
    expect(h.remove).not.toHaveBeenCalled()
    expect(h.logged().at(-1)).toEqual([
      'warn',
      'zigbee2mqtt: removal refused',
      {
        tags: { deviceId: DEVICE },
        meta: expect.objectContaining({ error: 'device did not answer' }),
      },
    ])
  })

  it('a deletion that fails after the network removal says so, and the retry finishes it', async () => {
    const h = harness()
    h.remove.mockRejectedValueOnce(new Error('the hub is busy'))
    const done = run(h)
    await h.answer()
    expect(await done).toMatch(/left the Zigbee network.*not deleted.*the hub is busy/)
    h.unlist()
    expect(await run(h)).toBeNull()
    expect(h.sent()).toHaveLength(1)
    expect(h.remove.mock.calls).toEqual([[DEVICE], [DEVICE]])
  })

  it('a node that was never adopted only leaves the network', async () => {
    const h = harness([])
    const done = run(h)
    await h.answer()
    expect(await done).toBeNull()
    expect(h.remove).not.toHaveBeenCalled()
    expect(h.lines.map((l) => l.message)).not.toContain('zigbee2mqtt: device deleted in Dominevo')
  })

  it('asks nothing of the network when the Dominevo devices cannot be read', async () => {
    const h = harness()
    h.listPersisted.mockRejectedValueOnce(new Error('store closed'))
    expect(await run(h)).toMatch(/nothing was removed.*store closed/)
    expect(h.sent()).toHaveLength(0)
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('deletes a flat firmware device adopted beside the device too', async () => {
    const h = harness([...ADOPTED, { id: 70, stableId: `${STABLE}#update` }])
    const done = run(h)
    await h.answer()
    expect(await done).toBeNull()
    expect(h.remove.mock.calls).toEqual([[DEVICE], [70]])
  })

  it('an unlisted device is not deleted while the server is not connected', async () => {
    const h = harness()
    h.unlist()
    h.net.last.drop()
    expect(await run(h)).toMatch(/not connected/)
    expect(h.remove).not.toHaveBeenCalled()
  })
})

describe('a device the server stops listing without our request', () => {
  it('is not deleted', async () => {
    const h = harness()
    h.unlist()
    await Promise.resolve()
    expect(h.remove).not.toHaveBeenCalled()
  })
})
