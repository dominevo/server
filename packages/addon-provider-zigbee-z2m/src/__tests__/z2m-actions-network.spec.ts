import type { PeerBytesBufferOffer, PeerBytesOfferResult } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { Z2mActionError, Z2mManagement } from '../z2m-actions.js'
import { Z2mHub } from '../z2m-hub.js'
import { bridgeDevicesPayload, bridgeInfoPayload } from './fixtures/z2m-fixtures.js'
import { dominevoDevicesOf, Z2mNodeRemoval } from '../z2m-remove.js'
import { FakeNet, type LogLine, ManualTimers, recordingLogger } from './fakes.js'

const DOOR = '0x00158d0001a2b3c4'
const ZIP = Buffer.from('PK-backup-bytes')

function harness(peerBytes = true) {
  const hub = new Z2mHub()
  const net = new FakeNet()
  const lines: LogLine[] = []
  hub.connect(
    'z2m-1',
    { host: 'z2m.lan', port: 8080, tls: false, token: null },
    recordingLogger(),
    { factory: net.factory, timers: new ManualTimers() },
  )
  net.last.open()
  net.last.push('bridge/devices', bridgeDevicesPayload)
  hub.bindDevice('z2m-1', DOOR, 7)
  const offers: PeerBytesBufferOffer[] = []
  const offerBuffer = async (offer: PeerBytesBufferOffer): Promise<PeerBytesOfferResult> => {
    offers.push(offer)
    return {
      kind: 'ticket',
      ticket: {
        url: 'http://127.0.0.1:1/t',
        hostNodeId: 'hub',
        expiresAtMs: 1,
        declaredBytes: offer.bytes.byteLength,
      },
    }
  }
  const removal = new Z2mNodeRemoval(
    hub,
    recordingLogger(),
    dominevoDevicesOf({ listPersisted: async () => [], remove: async () => {} }),
  )
  const management = new Z2mManagement(
    hub,
    recordingLogger(lines),
    removal,
    undefined,
    Date.now,
    peerBytes ? { offerBuffer } : undefined,
  )
  const sent = (topic: string) =>
    net.last.sentEnvelopes().filter((e) => e.topic === `bridge/request/${topic}`)
  const answer = (topic: string, data: unknown, status: 'ok' | 'error' = 'ok', error?: string) => {
    const all = sent(topic)
    net.last.push(`bridge/response/${topic}`, {
      data,
      status,
      ...(error === undefined ? {} : { error }),
      transaction: all[all.length - 1]?.payload['transaction'],
    })
  }
  const bindGateway = () => {
    net.last.push('bridge/info', bridgeInfoPayload)
    hub.bindDevice('z2m-1', bridgeInfoPayload.coordinator.ieee_address, 1)
  }
  return { management, sent, answer, lines, offers, bindGateway }
}

describe('re-interview and configure', () => {
  it('asks the server to interview and to configure one device, by its address', async () => {
    const h = harness()
    const interview = h.management.interviewDevice({ device: 'door_front' })
    expect(h.sent('device/interview')[0]?.payload).toMatchObject({ id: DOOR })
    h.answer('device/interview', {})
    await expect(interview).resolves.toMatchObject({
      message: expect.stringContaining('door_front'),
    })
    const configure = h.management.configureDevice({ device: DOOR })
    expect(h.sent('device/configure')[0]?.payload).toMatchObject({ id: DOOR })
    h.answer('device/configure', {})
    await configure
  })

  it('a refusal is a typed error carrying the server reason; the log line is tagged with the device', async () => {
    const h = harness()
    const pending = h.management.interviewDevice({ device: 'door_front' })
    h.answer('device/interview', {}, 'error', 'device is asleep')
    const err = await pending.then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(Z2mActionError)
    expect(err).toMatchObject({ action: 'interviewDevice', reason: 'device is asleep' })
    const warn = h.lines.find((l) => l.level === 'warn')
    expect(warn?.extras).toMatchObject({ tags: { deviceId: 7 } })
  })

  it('refuses a device the server does not list, without a request', async () => {
    const h = harness()
    await expect(h.management.configureDevice({ device: 'ghost' })).rejects.toThrow(/does not list/)
    expect(h.sent('device/configure')).toHaveLength(0)
  })
})

describe('a line about a device the table does not list', () => {
  it('carries the Gateway deviceId', async () => {
    const h = harness()
    h.bindGateway()
    const pending = h.management.bindDevice({ from: 'ghost', to: 'door_front' })
    h.answer('device/bind', {}, 'error', 'unknown device')
    await expect(pending).rejects.toBeInstanceOf(Z2mActionError)
    expect(h.lines.find((l) => l.level === 'warn')?.extras).toMatchObject({ tags: { deviceId: 1 } })
  })

  it('before the Gateway is bound, the line names why it has no deviceId', async () => {
    const h = harness()
    const pending = h.management.bindDevice({ from: 'ghost', to: 'door_front' })
    h.answer('device/bind', {}, 'error', 'unknown device')
    await expect(pending).rejects.toBeInstanceOf(Z2mActionError)
    expect(h.lines.find((l) => l.level === 'warn')?.extras).toMatchObject({
      meta: { noDeviceId: expect.stringMatching(/Gateway/) },
    })
  })
})

describe('bind and unbind', () => {
  it('sends from, to and the clusters as given', async () => {
    const h = harness()
    const bind = h.management.bindDevice({
      from: 'door_front',
      to: 'weather_balcony',
      clusters: ['genOnOff', 'genLevelCtrl'],
    })
    expect(h.sent('device/bind')[0]?.payload).toMatchObject({
      from: 'door_front',
      to: 'weather_balcony',
      clusters: ['genOnOff', 'genLevelCtrl'],
    })
    h.answer('device/bind', {})
    await bind
    const unbind = h.management.unbindDevice({ from: 'door_front', to: 'weather_balcony' })
    expect(h.sent('device/unbind')[0]?.payload).toMatchObject({
      from: 'door_front',
      to: 'weather_balcony',
    })
    expect(h.sent('device/unbind')[0]?.payload).not.toHaveProperty('clusters')
    h.answer('device/unbind', {})
    await unbind
  })

  it('needs both ends', async () => {
    const h = harness()
    await expect(h.management.bindDevice({ from: 'door_front', to: ' ' })).rejects.toThrow(/both/)
  })
})

describe('backup', () => {
  it('offers the zip through peer bytes and returns a ticket, never the bytes', async () => {
    const h = harness()
    const pending = h.management.backupNetwork({})
    h.answer('backup', { zip: ZIP.toString('base64') })
    const out = await pending
    expect(h.offers).toHaveLength(1)
    expect(h.offers[0]?.bytes.equals(ZIP)).toBe(true)
    expect(h.offers[0]?.contentType).toBe('application/zip')
    expect(out).toMatchObject({ bytes: ZIP.byteLength, ticket: { hostNodeId: 'hub' } })
    expect(JSON.stringify(out)).not.toContain(ZIP.toString('base64'))
  })

  it('without a peer-bytes transport it refuses by name instead of inlining the bytes', async () => {
    const h = harness(false)
    const pending = h.management.backupNetwork({})
    h.answer('backup', { zip: ZIP.toString('base64') })
    await expect(pending).rejects.toThrow(/peer-bytes/)
  })

  it('an answer without a zip is an error, not an empty success', async () => {
    const h = harness()
    const pending = h.management.backupNetwork({})
    h.answer('backup', {})
    await expect(pending).rejects.toThrow(/no backup/)
  })
})

describe('health check', () => {
  it('reports what the server says', async () => {
    const h = harness()
    const pending = h.management.healthCheck({})
    h.answer('health_check', { healthy: true })
    expect(await pending).toMatchObject({ healthy: true })
    const second = h.management.healthCheck({})
    h.answer('health_check', { healthy: false })
    expect(await second).toMatchObject({ healthy: false })
  })
})

describe('remove goes through the one implementation', () => {
  it('the action sends block too, and a refusal is an error with the server reason', async () => {
    const h = harness()
    const done = h.management.removeDevice({ device: 'door_front', force: true, block: true })
    await vi.waitFor(() => expect(h.sent('device/remove')).toHaveLength(1))
    expect(h.sent('device/remove')[0]?.payload).toMatchObject({
      id: '0x00158d0001a2b3c4',
      force: true,
      block: true,
    })
    h.answer('device/remove', {}, 'error', 'device did not answer')
    await expect(done).rejects.toThrow('device did not answer')
  })
})
