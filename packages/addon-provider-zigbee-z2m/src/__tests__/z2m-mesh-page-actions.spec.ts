import { describe, expect, it, vi } from 'vitest'
import { MeshNetworkNotFoundError, MeshScanTracker } from '@dominevo/types'
import { Z2mHub } from '../z2m-hub.js'
import { MeshNodeNotFoundError } from '../z2m-mesh.js'
import { buildZ2mMeshPageHandlers } from '../z2m-mesh-page-actions.js'
import { bridgeDevicesPayload, bridgeInfoPayload, networkMapData } from './fixtures/z2m-fixtures.js'
import { FakeNet, ManualTimers, recordingLogger } from './fakes.js'

const COORD = '0x00124b0000000000'
const DOOR = '0x00158d0001a2b3c4'
const NOW = 1_000_000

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
  net.last.push('bridge/devices', bridgeDevicesPayload)
  hub.bindDevice('z2m-1', COORD, 1)
  hub.bindDevice('z2m-1', DOOR, 2)
  const handlers = buildZ2mMeshPageHandlers({
    hub,
    integrations: async () => [{ id: 'z2m-1', name: 'Home Zigbee' }],
    scans: new MeshScanTracker(() => NOW),
    now: () => NOW,
  })
  const sent = (topic: string) =>
    net.last.sentEnvelopes().filter((e) => e.topic === `bridge/request/${topic}`)
  const answer = (
    topic: string,
    status: 'ok' | 'error',
    data: unknown = {},
    error?: string,
  ): void => {
    const last = sent(topic).at(-1)
    net.last.push(`bridge/response/${topic}`, {
      data,
      status,
      ...(error === undefined ? {} : { error }),
      transaction: last?.payload['transaction'],
    })
  }
  return { handlers, sent, answer }
}

describe('Zigbee2MQTT mesh page actions', () => {
  it('meshNetworks lists each integration with whether its link is up', async () => {
    const h = harness()
    const { networks } = await h.handlers.meshNetworks({})
    expect(networks).toHaveLength(1)
    expect(networks[0]).toMatchObject({ id: 'z2m-1', name: 'Home Zigbee' })
  })

  it('meshSnapshot answers from the device table with no scan sent and no map yet', async () => {
    const h = harness()
    const snapshot = await h.handlers.meshSnapshot({ networkId: 'z2m-1' })
    expect(h.sent('networkmap')).toHaveLength(0)
    expect(snapshot.topology.readAt).toBeNull()
    expect(snapshot.topology.network).toMatchObject({ technology: 'zigbee', channel: 15 })
    expect(snapshot.features).toMatchObject({ supportsJoin: true, maxJoinDurationS: 254 })
    expect(snapshot.scan).toMatchObject({ running: false, result: null })
    expect(snapshot.serverNow).toBe(NOW)
  })

  it('meshScanStart returns at once with the request sent and the answer still pending, then the snapshot polls it to done', async () => {
    const h = harness()
    const started = await h.handlers.meshScanStart({ networkId: 'z2m-1' })
    expect(started.scan).toMatchObject({ running: true, startedAt: NOW })
    await vi.waitFor(() => expect(h.sent('networkmap')).toHaveLength(1))
    // The scan has not been answered: the page still sees it running.
    expect((await h.handlers.meshSnapshot({ networkId: 'z2m-1' })).scan.running).toBe(true)
    // A second press joins it: no second request.
    await h.handlers.meshScanStart({ networkId: 'z2m-1' })
    expect(h.sent('networkmap')).toHaveLength(1)
    h.answer('networkmap', 'ok', networkMapData)
    await vi.waitFor(async () => {
      const snapshot = await h.handlers.meshSnapshot({ networkId: 'z2m-1' })
      expect(snapshot.scan).toMatchObject({
        running: false,
        error: null,
        result: { readNodes: 2, failedNodes: 0, skippedNodes: 2 },
      })
      expect(snapshot.topology.links.length).toBeGreaterThan(0)
    })
  })

  it('a failed scan lands in the state, not in the request', async () => {
    const h = harness()
    await h.handlers.meshScanStart({ networkId: 'z2m-1' })
    await vi.waitFor(() => expect(h.sent('networkmap')).toHaveLength(1))
    h.answer('networkmap', 'error', {}, 'busy')
    await vi.waitFor(async () => {
      const { scan } = await h.handlers.meshSnapshot({ networkId: 'z2m-1' })
      expect(scan.running).toBe(false)
      expect(scan.error).toContain('busy')
    })
  })

  it('meshNodeDiagnostics names the product of a node and refuses one the network does not list', async () => {
    const h = harness()
    const diagnostics = await h.handlers.meshNodeDiagnostics({ networkId: 'z2m-1', nodeKey: DOOR })
    expect(diagnostics).toMatchObject({ nodeKey: DOOR, deviceId: 2, vendor: 'Aqara' })
    await expect(
      h.handlers.meshNodeDiagnostics({ networkId: 'z2m-1', nodeKey: '0xdeadbeef' }),
    ).rejects.toBeInstanceOf(MeshNodeNotFoundError)
  })

  it('meshOpenJoin sends the window capped at the server maximum and answers when it closes', async () => {
    const h = harness()
    const opened = h.handlers.meshOpenJoin({ networkId: 'z2m-1', durationS: 900 })
    expect(h.sent('permit_join')[0]?.payload).toMatchObject({ time: 254 })
    h.answer('permit_join', 'ok')
    expect(await opened).toMatchObject({ open: true, closesAt: NOW + 254_000 })
  })

  it('meshRemoveNode passes force and block and reports the refusal reason', async () => {
    const h = harness()
    const done = h.handlers.meshRemoveNode({
      networkId: 'z2m-1',
      nodeKey: DOOR,
      force: true,
      block: true,
    })
    expect(h.sent('device/remove')[0]?.payload).toMatchObject({
      id: DOOR,
      force: true,
      block: true,
    })
    h.answer('device/remove', 'error', {}, 'device did not answer')
    expect(await done).toEqual({ removed: false, error: 'device did not answer' })
  })

  it('meshRemoveNode refuses a node outside the network without asking the server', async () => {
    const h = harness()
    const result = await h.handlers.meshRemoveNode({ networkId: 'z2m-1', nodeKey: '0xdeadbeef' })
    expect(result.removed).toBe(false)
    expect(h.sent('device/remove')).toHaveLength(0)
  })

  it('every action refuses a network with no open session', async () => {
    const h = harness()
    await expect(h.handlers.meshSnapshot({ networkId: 'nope' })).rejects.toBeInstanceOf(
      MeshNetworkNotFoundError,
    )
    await expect(h.handlers.meshScanStart({ networkId: 'nope' })).rejects.toBeInstanceOf(
      MeshNetworkNotFoundError,
    )
  })
})
