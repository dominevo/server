import { describe, expect, it, vi } from 'vitest'
import { readErrorI18n } from '@dominevo/types'
import { Z2mManagement } from '../z2m-actions.js'
import { Z2mHub } from '../z2m-hub.js'
import { z2mNetworkSource } from '../z2m-mesh-page-actions.js'
import { dominevoDevicesOf, type PersistedRow, Z2mNodeRemoval } from '../z2m-remove.js'
import { bridgeDevicesPayload, bridgeInfoPayload } from './fixtures/z2m-fixtures.js'
import { FakeNet, type LogLine, ManualTimers, recordingLogger } from './fakes.js'

const DOOR = '0x00158d0001a2b3c4'
const STABLE = `provider-zigbee-z2m:z2m-1:${DOOR}`
const OTHER = '0x00158d0002d4e5f6'
const COORDINATOR = bridgeInfoPayload.coordinator.ieee_address
const GATEWAY = 1
const DEVICE = 6227
const FIRMWARE = 6298

const ADOPTED: readonly PersistedRow[] = [
  { id: DEVICE, stableId: STABLE },
  { id: FIRMWARE, stableId: `${STABLE}-update` },
  { id: 50, stableId: `provider-zigbee-z2m:z2m-2:${DOOR}` },
]
/** Every row a typed text could be mistaken for: the Gateway and the children of the door. */
const REACHABLE: readonly PersistedRow[] = [
  ...ADOPTED,
  { id: GATEWAY, stableId: 'provider-zigbee-z2m:z2m-1:gateway' },
  { id: 70, stableId: `${STABLE}#update` },
  { id: 71, stableId: `${STABLE}-select-mode` },
  { id: 72, stableId: `provider-zigbee-z2m:z2m-1:${COORDINATOR}` },
  { id: 80, stableId: `provider-zigbee-z2m:z2m-1:${OTHER}` },
]
type BridgeDevice = (typeof bridgeDevicesPayload)[number]
const rowOf = (ieee: string): BridgeDevice => {
  const row = bridgeDevicesPayload.find((d) => d.ieee_address === ieee)
  if (row === undefined) throw new Error(`no fixture for ${ieee}`)
  return row
}

function harness(rows: readonly PersistedRow[] = ADOPTED, tableArrives = true) {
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
  if (tableArrives) net.last.push('bridge/devices', bridgeDevicesPayload)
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
  /** A server that was reset lists its coordinator and nothing else. */
  const reset = (): void =>
    net.last.push(
      'bridge/devices',
      bridgeDevicesPayload.filter((d) => d.type === 'Coordinator'),
    )
  /** The server publishes exactly these rows, in this order. */
  const list = (...devices: readonly object[]): void => net.last.push('bridge/devices', devices)
  const logged = () => lines.map((l) => [l.level, l.message, l.extras])
  return {
    net,
    page,
    management,
    sent,
    answer,
    unlist,
    reset,
    list,
    listPersisted,
    remove,
    lines,
    logged,
  }
}

type Harness = ReturnType<typeof harness>

/** Both ways in, reduced to one shape: the error text, or null when all went well. */
const PATHS: ReadonlyArray<{
  readonly name: string
  readonly run: (h: Harness, id?: string) => Promise<string | null>
}> = [
  {
    name: 'the network page',
    run: async (h, id = DOOR) => (await h.page.remove(id, false, false)).error ?? null,
  },
  {
    name: 'the admin action',
    run: (h, id = DOOR) =>
      h.management.removeDevice({ device: id }).then(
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

  it.each([
    'gateway',
    `${DOOR}-update`,
    `${DOOR}#update`,
    `${DOOR}-select-mode`,
    `x${DOOR}`,
  ])('an unlisted id that is not an address deletes nothing: %s', async (id) => {
    const h = harness(REACHABLE)
    expect(await run(h, id)).toMatch(/not a node|does not list/)
    expect(h.sent()).toHaveLength(0)
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('an upper-case address is the same listed device', async () => {
    const h = harness()
    const done = run(h, DOOR.toUpperCase())
    await h.answer()
    expect(await done).toBeNull()
    expect(h.sent()[0]?.payload).toMatchObject({ id: DOOR })
    expect(h.remove.mock.calls).toEqual([[DEVICE]])
  })

  it('an upper-case address finds the device that already left the network', async () => {
    const h = harness()
    h.unlist()
    expect(await run(h, DOOR.toUpperCase())).toBeNull()
    expect(h.remove.mock.calls).toEqual([[DEVICE]])
  })

  it.each([
    COORDINATOR,
    COORDINATOR.toUpperCase(),
    'Coordinator',
  ])('the coordinator is never removed: %s', async (id) => {
    const h = harness(REACHABLE)
    expect(await run(h, id)).toMatch(/coordinator cannot be removed/)
    expect(h.sent()).toHaveLength(0)
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('the coordinator is never removed while the server does not list it either', async () => {
    const h = harness(REACHABLE)
    h.net.last.push(
      'bridge/devices',
      bridgeDevicesPayload.filter((d) => d.type !== 'Coordinator'),
    )
    expect(await run(h, COORDINATOR)).toMatch(/coordinator cannot be removed/)
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('a server that lists only its coordinator is not believed', async () => {
    const h = harness()
    h.reset()
    expect(await run(h)).toMatch(/lists no device/)
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('a device named with the address of another one never stands in for it', async () => {
    const h = harness(REACHABLE)
    h.list(rowOf(COORDINATOR), { ...rowOf(OTHER), friendly_name: DOOR }, rowOf(DOOR))
    const done = run(h)
    await h.answer()
    expect(await done).toBeNull()
    expect(h.sent().map((e) => e.payload['id'])).toEqual([DOOR])
    expect(h.remove.mock.calls).toEqual([[DEVICE], [70]])
  })

  it('nor on the retry, once the device itself is gone', async () => {
    const h = harness(REACHABLE)
    h.list(rowOf(COORDINATOR), { ...rowOf(OTHER), friendly_name: DOOR }, rowOf(DOOR))
    h.remove.mockRejectedValueOnce(new Error('the hub is busy'))
    const done = run(h)
    await h.answer()
    expect(await done).toMatch(/not deleted/)
    h.list(rowOf(COORDINATOR), { ...rowOf(OTHER), friendly_name: DOOR })
    expect(await run(h)).toBeNull()
    expect(h.sent()).toHaveLength(1)
    expect(h.remove.mock.calls).toEqual([[DEVICE], [DEVICE], [70]])
  })

  it('a device named with the address of the coordinator does not hide the coordinator', async () => {
    const h = harness(REACHABLE)
    h.list({ ...rowOf(OTHER), friendly_name: COORDINATOR }, rowOf(COORDINATOR))
    expect(await run(h, COORDINATOR)).toMatch(/coordinator cannot be removed/)
    expect(h.sent()).toHaveLength(0)
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('a name carried by two devices is refused, not picked', async () => {
    const h = harness(REACHABLE)
    h.list(rowOf(COORDINATOR), { ...rowOf(OTHER), friendly_name: 'door_front' }, rowOf(DOOR))
    expect(await run(h, 'door_front')).toMatch(/2 devices.*door_front.*address/)
    expect(h.sent()).toHaveLength(0)
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('a name is sent as the address of its row', async () => {
    const h = harness()
    const done = run(h, 'door_front')
    await h.answer()
    expect(await done).toBeNull()
    expect(h.sent()[0]?.payload).toMatchObject({ id: DOOR })
  })

  it('the retry succeeds when the deletion that failed had completed', async () => {
    const h = harness()
    h.remove.mockRejectedValueOnce(new Error('timeout'))
    const done = run(h)
    await h.answer()
    expect(await done).toMatch(/not deleted.*timeout/)
    h.unlist()
    h.listPersisted.mockResolvedValue([])
    expect(await run(h)).toBeNull()
    expect(h.sent()).toHaveLength(1)
  })

  it('a retry whose read fails does not claim success, nor that nothing was removed', async () => {
    const h = harness()
    h.remove.mockRejectedValueOnce(new Error('timeout'))
    const done = run(h)
    await h.answer()
    await done
    h.unlist()
    h.listPersisted.mockRejectedValueOnce(new Error('store closed'))
    expect(await run(h)).toMatch(/left the Zigbee network.*store closed/)
    expect(h.remove).toHaveBeenCalledTimes(1)
  })

  it('the retry deletes the last device of a network, which now lists its coordinator alone', async () => {
    const h = harness()
    h.list(rowOf(COORDINATOR), rowOf(DOOR))
    h.remove.mockRejectedValueOnce(new Error('the hub is busy'))
    const done = run(h)
    await h.answer()
    expect(await done).toMatch(/not deleted/)
    h.reset()
    expect(await run(h)).toBeNull()
    expect(h.remove.mock.calls).toEqual([[DEVICE], [DEVICE]])
  })

  it('a device paired and adopted again is not covered by its earlier removal', async () => {
    const h = harness()
    const done = run(h)
    await h.answer()
    await done
    h.reset()
    h.listPersisted.mockResolvedValue([{ id: 9001, stableId: STABLE }])
    expect(await run(h)).toMatch(/lists no device/)
    expect(h.remove.mock.calls).toEqual([[DEVICE]])
  })

  it('a removal the server refused is not remembered as accepted', async () => {
    const h = harness()
    const done = run(h)
    await h.answer('device did not answer')
    await done
    h.reset()
    expect(await run(h)).toMatch(/lists no device/)
    expect(h.remove).not.toHaveBeenCalled()
  })

  it.each([DOOR, 'door_front'])('says the list has not arrived yet: %s', async (id) => {
    const h = harness(ADOPTED, false)
    const text = await run(h, id).catch((err: unknown) => {
      expect(readErrorI18n(err)?.code).toBe('zigbee.device-list-pending')
      return err instanceof Error ? err.message : String(err)
    })
    expect(text).toMatch(/list has not arrived yet/)
    expect(h.remove).not.toHaveBeenCalled()
    expect(h.logged().at(-1)?.[1]).toBe('zigbee2mqtt: removal refused')
  })

  it.each([
    ['its address in bridge/info', bridgeInfoPayload, 'Unknown'],
    ['its type in the list', { ...bridgeInfoPayload, coordinator: undefined }, 'Coordinator'],
  ])('knows the coordinator by %s alone', async (_signal, info, type) => {
    const h = harness(REACHABLE)
    h.net.last.push('bridge/info', info)
    h.list({ ...rowOf(COORDINATOR), type })
    expect(await run(h, COORDINATOR)).toMatch(/coordinator cannot be removed/)
    // Nor does it count as a device that proves the list is a real one.
    expect(await run(h)).toMatch(/lists no device/)
    expect(h.sent()).toHaveLength(0)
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
