import { describe, expect, it, vi } from 'vitest'
import { Z2M_JOIN_EVENTS_MAX, Z2mHub } from '../z2m-hub.js'
import { z2mNetworkSource } from '../z2m-mesh-page-actions.js'
import { bridgeDevicesPayload, bridgeInfoPayload } from './fixtures/z2m-fixtures.js'
import { dominevoDevicesOf, Z2mNodeRemoval } from '../z2m-remove.js'
import { FakeNet, type LogLine, ManualTimers, recordingLogger } from './fakes.js'

const COORD = '0x00124b0000000000'
const DOOR = '0x00158d0001a2b3c4'
const WEATHER = '0x00158d0002d4e5f6'
const PLUG = '0x00158d0003aaaaaa'
const NOW = 1_000_000
const SECRET = 'CAFE-0123-4567-89AB-INSTALL'

function harness() {
  const net = new FakeNet()
  const hub = new Z2mHub()
  const lines: LogLine[] = []
  hub.connect(
    'z2m-1',
    { host: 'z2m.lan', port: 8080, tls: false, token: null },
    recordingLogger(lines),
    { factory: net.factory, timers: new ManualTimers() },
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
  const mesh = z2mNetworkSource(hub, 'z2m-1', removal, () => NOW)
  const sent = (topic: string) =>
    net.last.sentEnvelopes().filter((e) => e.topic === `bridge/request/${topic}`)
  const answer = (topic: string, status: 'ok' | 'error', error?: string): void => {
    const all = sent(topic)
    const last = all[all.length - 1]
    net.last.push(`bridge/response/${topic}`, {
      data: {},
      status,
      ...(error === undefined ? {} : { error }),
      transaction: last?.payload['transaction'],
    })
  }
  return { net, hub, mesh, sent, answer, lines }
}

describe('the Zigbee2MQTT network features', () => {
  it('says honestly what Zigbee2MQTT supports', async () => {
    const h = harness()
    expect(h.mesh.features()).toEqual({
      supportsJoin: true,
      supportsRouterJoin: true,
      credentialKinds: ['install-code'],
      supportsRemove: true,
      supportsForceRemove: true,
      supportsBlock: true,
      maxJoinDurationS: 254,
      supportsRename: true,
      externalRename: { label: 'Home Assistant' },
    })
  })
})

describe('opening the join window and reading its state over Zigbee2MQTT', () => {
  it('opens the window, caps it at the server maximum and reports when it closes', async () => {
    const h = harness()
    const opened = h.mesh.openJoin({ durationS: 900 })
    expect(h.sent('permit_join')[0]?.payload).toMatchObject({ time: 254 })
    expect(h.sent('permit_join')[0]?.payload).not.toHaveProperty('device')
    h.answer('permit_join', 'ok')
    expect(await opened).toEqual({
      open: true,
      closesAt: NOW + 254_000,
      via: null,
      supportsRouterJoin: true,
    })
  })

  it('joins through a chosen router: the server is told the router by its friendly name', async () => {
    const h = harness()
    const opened = h.mesh.openJoin({ durationS: 60, viaDeviceId: 4 })
    expect(h.sent('permit_join')[0]?.payload).toMatchObject({ time: 60, device: 'plug_hall' })
    h.answer('permit_join', 'ok')
    expect(await opened).toMatchObject({ open: true, via: 4 })
    h.net.last.push('bridge/info', {
      ...bridgeInfoPayload,
      permit_join: true,
      permit_join_end: NOW + 60_000,
    })
    expect(h.mesh.joinState()).toMatchObject({ via: 4 })
  })

  it('refuses a router that is not a node of this network', async () => {
    const h = harness()
    await expect(h.mesh.openJoin({ durationS: 60, viaDeviceId: 99 })).rejects.toThrow(
      /not a Zigbee2MQTT node/,
    )
    expect(h.sent('permit_join')).toHaveLength(0)
  })

  it('durationS 0 closes the window and forgets the router', async () => {
    const h = harness()
    const opened = h.mesh.openJoin({ durationS: 60, viaDeviceId: 4 })
    h.answer('permit_join', 'ok')
    await opened
    const closed = h.mesh.openJoin({ durationS: 0 })
    expect(h.sent('permit_join')[1]?.payload).toMatchObject({ time: 0 })
    h.answer('permit_join', 'ok')
    expect(await closed).toEqual({
      open: false,
      closesAt: null,
      via: null,
      supportsRouterJoin: true,
    })
  })

  it('getJoinState reads the server own answer: bridge/info permit_join and permit_join_end', async () => {
    const h = harness()
    expect(h.mesh.joinState()).toEqual({
      open: false,
      closesAt: null,
      via: null,
      supportsRouterJoin: true,
    })
    h.net.last.push('bridge/info', {
      ...bridgeInfoPayload,
      permit_join: true,
      permit_join_end: NOW + 30_000,
    })
    expect(h.mesh.joinState()).toMatchObject({
      open: true,
      closesAt: NOW + 30_000,
    })
    // A window the server left behind is not open: it reported an end that has passed.
    h.net.last.push('bridge/info', {
      ...bridgeInfoPayload,
      permit_join: true,
      permit_join_end: NOW - 1,
    })
    expect(h.mesh.joinState()).toMatchObject({ open: false })
  })

  it('a refusal from the server reaches the caller as the server own reason', async () => {
    const h = harness()
    const opened = h.mesh.openJoin({ durationS: 60 })
    h.answer('permit_join', 'error', 'coordinator is busy')
    await expect(opened).rejects.toThrow(/coordinator is busy/)
  })
})

describe('the join credential is a secret', () => {
  it('an install code is added to the server first, and its value is never logged, echoed or stored', async () => {
    const h = harness()
    const opened = h.mesh.openJoin({
      durationS: 60,
      credential: { kind: 'install-code', value: SECRET },
    })
    expect(h.sent('install_code/add')[0]?.payload).toMatchObject({ value: SECRET })
    expect(h.sent('permit_join')).toHaveLength(0)
    h.answer('install_code/add', 'ok')
    await new Promise((r) => setTimeout(r, 0))
    h.answer('permit_join', 'ok')
    const state = await opened
    expect(JSON.stringify(state)).not.toContain(SECRET)
    expect(JSON.stringify(h.lines)).not.toContain(SECRET)
    expect(JSON.stringify(h.sent('permit_join'))).not.toContain(SECRET)
  })

  it('a failed install code never opens the window, and the error does not carry the code', async () => {
    const h = harness()
    const opened = h.mesh.openJoin({
      durationS: 60,
      credential: { kind: 'install-code', value: SECRET },
    })
    h.answer('install_code/add', 'error', 'invalid install code')
    const failure = await opened.then(
      () => null,
      (err: unknown) => err,
    )
    expect(String(failure)).toMatch(/invalid install code/)
    expect(String(failure)).not.toContain(SECRET)
    expect(h.sent('permit_join')).toHaveLength(0)
    expect(JSON.stringify(h.lines)).not.toContain(SECRET)
  })

  it('a credential kind Zigbee2MQTT cannot take is refused, never ignored', async () => {
    const h = harness()
    await expect(
      h.mesh.openJoin({
        durationS: 60,
        credential: { kind: 'pskd', value: SECRET },
      }),
    ).rejects.toThrow(/does not take a pskd/)
    expect(h.sent('permit_join')).toHaveLength(0)
    expect(h.sent('install_code/add')).toHaveLength(0)
  })
})

describe('a window that never opened', () => {
  it('says the install code stays registered, on a line tagged with the Gateway', async () => {
    const h = harness()
    const opened = h.mesh.openJoin({
      durationS: 60,
      credential: { kind: 'install-code', value: SECRET },
    })
    h.answer('install_code/add', 'ok')
    await new Promise((r) => setTimeout(r, 0))
    h.answer('permit_join', 'error', 'coordinator is busy')
    await expect(opened).rejects.toThrow(/coordinator is busy/)
    const line = h.lines.find((l) => l.message.includes('install code stays registered'))
    expect(line?.level).toBe('warn')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 1 } })
    expect(JSON.stringify(h.lines)).not.toContain(SECRET)
  })
})

describe('removing a node over Zigbee2MQTT', () => {
  it('sends the remove with force and block as asked and reports removed', async () => {
    const h = harness()
    const done = h.mesh.remove(DOOR, true, true)
    await vi.waitFor(() => expect(h.sent('device/remove')).toHaveLength(1))
    expect(h.sent('device/remove')[0]?.payload).toMatchObject({
      id: DOOR,
      force: true,
      block: true,
    })
    h.answer('device/remove', 'ok')
    expect(await done).toEqual({ removed: true })
  })

  it('a refusal is removed:false with the reason, never a fake success', async () => {
    const h = harness()
    const done = h.mesh.remove(DOOR, false, false)
    await vi.waitFor(() => expect(h.sent('device/remove')).toHaveLength(1))
    expect(h.sent('device/remove')[0]?.payload).toMatchObject({ force: false, block: false })
    h.answer('device/remove', 'error', 'device did not answer')
    expect(await done).toEqual({ removed: false, error: 'device did not answer' })
  })

  it('refuses a node that is not in this network without asking the server', async () => {
    const h = harness()
    expect(await h.mesh.remove('0xdeadbeef', false, false)).toMatchObject({
      removed: false,
    })
    expect(h.sent('device/remove')).toHaveLength(0)
  })
})

describe('join progress from bridge/event', () => {
  const NEW = '0x00158d00ffee0001'

  it('a failed interview appears as a failed stage in the join state, with the node and the time', () => {
    const h = harness()
    h.net.last.push('bridge/event', {
      type: 'device_interview',
      data: { friendly_name: 'new_bulb', ieee_address: NEW, status: 'failed' },
    })
    const events = h.mesh.joinState().events
    expect(events).toHaveLength(1)
    expect(events?.[0]).toMatchObject({
      nodeKey: NEW,
      label: 'new_bulb',
      stage: 'failed',
      error: 'the interview failed',
    })
    expect(typeof events?.[0]?.at).toBe('number')
  })

  it('walks a node from announced through interviewing to ready, and a leave is left', () => {
    const h = harness()
    const push = (type: string, status?: string) =>
      h.net.last.push('bridge/event', {
        type,
        data: {
          friendly_name: 'x',
          ieee_address: NEW,
          ...(status === undefined ? {} : { status }),
        },
      })
    push('device_joined')
    push('device_interview', 'started')
    push('device_interview', 'successful')
    push('device_leave')
    expect(h.mesh.joinState().events?.map((e) => e.stage)).toEqual([
      'announced',
      'interviewing',
      'ready',
      'left',
    ])
  })

  it('a known device announcing itself is not a join, and the list is bounded', () => {
    const h = harness()
    h.net.last.push('bridge/event', {
      type: 'device_announce',
      data: { friendly_name: 'door_front', ieee_address: DOOR },
    })
    expect(h.mesh.joinState().events).toBeUndefined()
    for (let i = 0; i < Z2M_JOIN_EVENTS_MAX + 5; i++) {
      h.net.last.push('bridge/event', {
        type: 'device_joined',
        data: { friendly_name: `n${i}`, ieee_address: `0x${i}` },
      })
    }
    const events = h.mesh.joinState().events ?? []
    expect(events).toHaveLength(Z2M_JOIN_EVENTS_MAX)
    expect(events[events.length - 1]?.label).toBe(`n${Z2M_JOIN_EVENTS_MAX + 4}`)
  })

  it('opening a new window clears the list', async () => {
    const h = harness()
    h.net.last.push('bridge/event', {
      type: 'device_joined',
      data: { friendly_name: 'x', ieee_address: NEW },
    })
    expect(h.mesh.joinState().events).toHaveLength(1)
    const opened = h.mesh.openJoin({ durationS: 60 })
    h.answer('permit_join', 'ok')
    await opened
    expect(h.mesh.joinState().events).toBeUndefined()
  })

  it('a bridge event that does not parse is logged at debug with its type, not dropped silently', () => {
    const h = harness()
    h.net.last.push('bridge/event', { type: 'device_joined', data: { ieee_address: 42 } })
    const line = h.lines.find((l) => l.message.includes('did not parse'))
    expect(line?.level).toBe('debug')
    expect(line?.extras).toMatchObject({ meta: { type: 'device_joined' } })
  })
})
