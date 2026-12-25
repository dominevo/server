import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { Z2mHub } from '../z2m-hub.js'
import { Z2mMapStore, z2mMapRecordKinds } from '../z2m-map-store.js'
import { z2mNetworkSource } from '../z2m-mesh-page-actions.js'
import { bridgeDevicesPayload, bridgeInfoPayload, networkMapData } from './fixtures/z2m-fixtures.js'
import { dominevoDevicesOf, Z2mNodeRemoval } from '../z2m-remove.js'
import { FakeNet, ManualTimers, recordingLogger } from './fakes.js'

const COORD = '0x00124b0000000000'

async function boot(records: ReturnType<typeof makeInMemoryRecords>['records']) {
  await records.declare(z2mMapRecordKinds)
  const net = new FakeNet()
  const hub = new Z2mHub()
  const failures: unknown[] = []
  hub.useMapStore(new Z2mMapStore(records.kind(z2mMapRecordKinds['network-maps'])), (_id, err) =>
    failures.push(err),
  )
  hub.connect(
    'z2m-1',
    { host: 'z2m.lan', port: 8080, tls: false, token: null },
    recordingLogger(),
    {
      factory: net.factory,
      timers: new ManualTimers(),
    },
  )
  net.last.open()
  net.last.push('bridge/info', bridgeInfoPayload)
  net.last.push('bridge/devices', bridgeDevicesPayload)
  hub.bindDevice('z2m-1', COORD, 1)
  const removal = new Z2mNodeRemoval(
    hub,
    recordingLogger(),
    dominevoDevicesOf({ listPersisted: async () => [], remove: async () => {} }),
  )
  return { net, hub, failures, mesh: z2mNetworkSource(hub, 'z2m-1', removal, () => 5_000) }
}

describe('the held network map survives a restart', () => {
  it('a scan is persisted; a fresh hub restores it with its readAt and its links, and scans nothing', async () => {
    const mem = makeInMemoryRecords('provider-zigbee-z2m')
    const first = await boot(mem.records)
    const scan = first.mesh.scan()
    const sent = first.net.last
      .sentEnvelopes()
      .filter((e) => e.topic === 'bridge/request/networkmap')
    first.net.last.push('bridge/response/networkmap', {
      data: networkMapData,
      status: 'ok',
      transaction: sent[0]?.payload['transaction'],
    })
    await scan
    await new Promise((r) => setTimeout(r, 0))
    expect(first.failures).toEqual([])

    // A restart: a new process-wide hub, the same records.
    const second = await boot(mem.records)
    expect(second.mesh.topology().links).toEqual([])
    await second.hub.restoreMap('z2m-1')
    const topology = second.mesh.topology()
    expect(topology.readAt).toBe(5_000)
    expect(topology.links.length).toBeGreaterThan(0)
    expect(
      second.net.last.sentEnvelopes().filter((e) => e.topic === 'bridge/request/networkmap'),
    ).toHaveLength(0)
  })

  it('a map scanned after the restart is never overwritten by the older stored one', async () => {
    const mem = makeInMemoryRecords('provider-zigbee-z2m')
    await boot(mem.records)
    const h = await boot(mem.records)
    h.hub.holdMap('z2m-1', { readAt: 9_000, map: { type: 'raw', value: { nodes: [], links: [] } } })
    await h.hub.restoreMap('z2m-1')
    expect(h.hub.heldMap('z2m-1')?.readAt).toBe(9_000)
  })

  it('a store that cannot be read changes nothing and reports', async () => {
    const mem = makeInMemoryRecords('provider-zigbee-z2m')
    const h = await boot(mem.records)
    mem.failReads(true)
    await h.hub.restoreMap('z2m-1')
    expect(h.hub.heldMap('z2m-1')).toBeNull()
    expect(h.failures).toHaveLength(1)
  })
})
