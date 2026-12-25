import { describe, expect, it } from 'vitest'
import { MeshNodeNotFoundError } from '../z2m-mesh.js'
import { Z2mHub } from '../z2m-hub.js'
import { z2mNetworkSource } from '../z2m-mesh-page-actions.js'
import { bridgeDevicesPayload, bridgeInfoPayload, networkMapData } from './fixtures/z2m-fixtures.js'
import { dominevoDevicesOf, Z2mNodeRemoval } from '../z2m-remove.js'
import { FakeNet, ManualTimers, recordingLogger } from './fakes.js'

const COORD = '0x00124b0000000000'
const DOOR = '0x00158d0001a2b3c4'
const WEATHER = '0x00158d0002d4e5f6'
const PLUG = '0x00158d0003aaaaaa'

function harness() {
  const net = new FakeNet()
  const hub = new Z2mHub()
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
  net.last.push('bridge/devices', [
    ...bridgeDevicesPayload,
    {
      ieee_address: PLUG,
      type: 'Router',
      friendly_name: 'plug_hall',
      supported: true,
      power_source: 'Mains (single phase)',
      definition: { model: 'TS011F', vendor: 'Tuya', description: 'Plug', exposes: [] },
    },
  ])
  hub.bindDevice('z2m-1', COORD, 1)
  hub.bindDevice('z2m-1', DOOR, 2)
  hub.bindDevice('z2m-1', WEATHER, 3)
  hub.bindDevice('z2m-1', PLUG, 4)
  const removal = new Z2mNodeRemoval(
    hub,
    recordingLogger(),
    dominevoDevicesOf({ listPersisted: async () => [], remove: async () => {} }),
  )
  const mesh = z2mNetworkSource(hub, 'z2m-1', removal, () => 1_000)
  const answerScan = (): void => {
    const sent = net.last.sentEnvelopes().filter((e) => e.topic === 'bridge/request/networkmap')
    const last = sent[sent.length - 1]
    net.last.push('bridge/response/networkmap', {
      data: networkMapData,
      status: 'ok',
      transaction: last?.payload['transaction'],
    })
  }
  const scans = (): number =>
    net.last.sentEnvelopes().filter((e) => e.topic === 'bridge/request/networkmap').length
  return { net, hub, mesh, answerScan, scans }
}

describe('the Zigbee2MQTT network source', () => {
  it('answers from the device table without scanning: no map yet, no links, readAt null', async () => {
    const h = harness()
    const topology = h.mesh.topology()
    expect(h.scans()).toBe(0)
    expect(topology.readAt).toBeNull()
    expect(topology.network).toEqual({
      id: '0102030405060708',
      name: null,
      technology: 'zigbee',
      channel: 15,
      panId: 6754,
    })
    expect(topology.links).toEqual([])
    const door = topology.nodes.find((n) => n.nodeKey === DOOR)
    expect(door).toMatchObject({
      deviceId: 2,
      role: 'sleepy-end-device',
      power: 'battery',
      transport: 'zigbee',
    })
    expect(topology.nodes.find((n) => n.nodeKey === COORD)).toMatchObject({
      role: 'coordinator',
      deviceId: 1,
    })
    expect(topology.nodes.find((n) => n.nodeKey === PLUG)).toMatchObject({
      role: 'router',
      power: 'mains',
    })
  })

  it('a scan scans once, counts routers read, failures and the end devices it never queried', async () => {
    const h = harness()
    const pending = h.mesh.scan()
    expect(h.scans()).toBe(1)
    h.answerScan()
    await expect(pending).resolves.toEqual({ readNodes: 2, failedNodes: 0, skippedNodes: 2 })
    const topology = h.mesh.topology()
    expect(topology.readAt).toBe(1_000)
    expect(topology.links).toHaveLength(3)
    expect(topology.links.find((l) => l.from === WEATHER)).toMatchObject({ kind: 'route', lqi: 60 })
    expect(topology.links.find((l) => l.from === DOOR)).toMatchObject({
      kind: 'neighbor',
      lqi: 120,
    })
    expect(topology.nodes.find((n) => n.nodeKey === PLUG)?.lqi).toBe(120)
  })

  it('joins a scan already in flight instead of starting a second one', async () => {
    const h = harness()
    const a = h.mesh.scan()
    const b = h.mesh.scan()
    expect(h.scans()).toBe(1)
    h.answerScan()
    await a
    await expect(b).resolves.toEqual(await a)
  })

  it('a failed scan rejects with the reason and keeps the held diagnostics', async () => {
    const h = harness()
    const pending = h.mesh.scan()
    const rejected = expect(pending).rejects.toThrow(/busy/)
    const sent = h.net.last.sentEnvelopes().find((e) => e.topic === 'bridge/request/networkmap')
    h.net.last.push('bridge/response/networkmap', {
      data: {},
      status: 'error',
      error: 'busy',
      transaction: sent?.payload['transaction'],
    })
    await rejected
    expect(h.mesh.diagnostics(DOOR).vendor).toBe('Aqara')
  })

  it('diagnostics name the product and carry a node the scan could not read as a fault', async () => {
    const h = harness()
    const pending = h.mesh.scan()
    h.answerScan()
    await pending
    const diagnostics = h.mesh.diagnostics(WEATHER)
    expect(diagnostics).toMatchObject({
      vendor: 'Aqara',
      product: 'WSDCGQ11LM',
      networkFaults: ['lqi'],
      wifi: null,
    })
    expect(() => h.mesh.diagnostics('0xdead')).toThrow(MeshNodeNotFoundError)
  })
})
