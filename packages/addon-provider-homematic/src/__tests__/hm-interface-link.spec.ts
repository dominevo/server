/**
 * Each Homematic device follows the interface of the CCU it is on (planning#1721), never the
 * session as a whole: one interface down takes its own devices, and one back brings only its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { deviceLink } from '../homematic-interface-link.js'
import { INTEGRATION_ID, valueEvent } from './hm-container-fold-harness.js'
import {
  batteryChild,
  batteryDevice,
  expectConfirmed,
  expectNotKnown,
  GROUPS,
  join,
  RADIO,
  source,
  WIRED,
} from './hm-interface-fixtures.js'
import { last, openSession } from './hm-session-harness.js'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  homematicFacades.clear()
  vi.useRealTimers()
})

const ON_RADIO = 'RADIO00000001'
const ON_WIRE = 'WIRED00000001'
const GROUP = 'INT0000001'
const NOWHERE = 'NOWHERE000001'

async function house(unreachable = false) {
  const session = openSession(
    true,
    source([
      batteryDevice(ON_RADIO, RADIO, false),
      batteryDevice(ON_WIRE, WIRED, false, unreachable),
      batteryDevice(GROUP, GROUPS, false),
      batteryDevice(NOWHERE, null, false),
    ]),
  )
  await session.connect('a')
  const radio = await join(session, batteryChild(ON_RADIO, 21))
  const wired = await join(session, batteryChild(ON_WIRE, 22))
  const group = await join(session, batteryChild(GROUP, 23))
  const nowhere = await join(session, batteryChild(NOWHERE, 24))
  const online = () => ({
    radio: radio.device.online,
    wired: wired.device.online,
    group: group.device.online,
    nowhere: nowhere.device.online,
  })
  const session_ = () => homematicFacades.getSession(INTEGRATION_ID)?.getInfo().status
  return {
    session,
    radio,
    wired,
    group,
    nowhere,
    online,
    status: session_,
  }
}

describe('each device follows its own interface', () => {
  it('one of three down takes its own devices, and the integration stays connected', async () => {
    const h = await house()
    h.session.tell(RADIO, 'RECONNECTING')
    expect(h.online()).toEqual({ radio: false, wired: true, group: true, nowhere: false })
    expect(h.status()).toBe('connected')
    h.session.tell(RADIO, 'CONNECTED')
    expect(h.online()).toEqual({ radio: true, wired: true, group: true, nowhere: true })
    expectConfirmed(h.radio)
  })

  it('two down and one back: the devices of the one still down stay offline', async () => {
    const h = await house()
    h.session.tell(RADIO, 'RECONNECTING')
    h.session.tell(WIRED, 'RECONNECTING')
    h.session.tell(WIRED, 'CONNECTED')
    expect(h.online()).toEqual({ radio: false, wired: true, group: true, nowhere: false })
    h.session.tell(RADIO, 'FAILED')
    expect(h.online()).toMatchObject({ radio: false, wired: true })
  })

  it('all down: everything is offline, the integration too; one back brings its own', async () => {
    const h = await house()
    for (const name of [RADIO, WIRED, GROUPS]) h.session.tell(name, 'RECONNECTING')
    expect(h.online()).toEqual({ radio: false, wired: false, group: false, nowhere: false })
    expect(h.status()).toBe('disconnected')
    h.session.tell(WIRED, 'CONNECTED')
    expect(h.online()).toEqual({ radio: false, wired: true, group: false, nowhere: false })
    expect(h.status()).toBe('connected')
  })

  it('a push of a device does not vouch for it while its interface is down', async () => {
    const h = await house()
    h.session.tell(RADIO, 'RECONNECTING')
    last(h.session).emit({ ...valueEvent(`${ON_RADIO}:0`, 'UNREACH', false), device: ON_RADIO })
    expect(h.radio.device.online).toBe(false)
  })

  it('a session that reported an error still loses the devices of an interface', async () => {
    const h = await house()
    h.session.fail(new Error('system error'))
    h.session.tell(RADIO, 'RECONNECTING')
    expect(h.status()).toBe('error')
    expect(h.online()).toMatchObject({ radio: false, wired: true })
  })

  it('a device whose interface is unknown says so once', async () => {
    const h = await house()
    for (const state of ['RECONNECTING', 'CONNECTED', 'RECONNECTING'] as const) {
      h.session.tell(RADIO, state)
    }
    const lines = h.nowhere.h.warnings.filter((line) => line.message.includes('interface'))
    expect(lines).toHaveLength(1)
    expect(lines[0]?.extras).toMatchObject({ tags: { deviceId: 24 } })
  })

  it('a change of connection forgets what the old library reported', async () => {
    const h = await house()
    h.session.tell(RADIO, 'RECONNECTING')
    await h.session.connect('b')
    expect(h.online()).toEqual({ radio: true, wired: true, group: true, nowhere: true })
  })

  it('an interface that never comes up: no library starts, so nothing is vouched for', async () => {
    const session = openSession(false, source([batteryDevice(ON_WIRE, WIRED, false)]))
    await session.connect('a')
    const wired = await join(session, batteryChild(ON_WIRE, 22))
    await vi.advanceTimersByTimeAsync(600_000)
    expectNotKnown(wired)
  })
})

describe('one mechanism: the library recovers each interface and says so', () => {
  it('one interface down casts no doubt on the others, and nothing else asks the CCU', async () => {
    const h = await house()
    h.session.tell(RADIO, 'RECONNECTING')
    expectConfirmed(h.wired)
    expectConfirmed(h.group)
    expect(vi.getTimerCount()).toBe(0)
    h.session.tell(RADIO, 'FAILED')
    await vi.advanceTimersByTimeAsync(600_000)
    expectConfirmed(h.wired)
    expectConfirmed(h.group)
    expect(h.radio.device.online).toBe(false)
  })

  it('a device the CCU cannot reach stays offline when another interface comes and goes', async () => {
    const h = await house(true)
    for (const state of ['RECONNECTING', 'CONNECTED'] as const) h.session.tell(RADIO, state)
    expect(h.wired.device.online).toBe(false)
  })
})

describe('deviceLink', () => {
  const both = {
    channels: [
      ...batteryDevice('A', RADIO, true).channels,
      ...batteryDevice('A', GROUPS, true).channels,
    ],
  }
  const interfaces = (down: string) =>
    [RADIO, WIRED, GROUPS].map((name) => ({ name, link: name === down ? 'down' : 'up' }) as const)

  it('channels on two interfaces need both', () => {
    expect(deviceLink(both, interfaces(RADIO))).toBe('down')
    expect(deviceLink(both, interfaces(GROUPS))).toBe('down')
    expect(deviceLink(both, interfaces(WIRED))).toBe('up')
  })

  it('no data point names an interface', () => {
    expect(deviceLink(batteryDevice('A', null, true), interfaces(RADIO))).toBe('unidentified')
    expect(deviceLink({ channels: [] }, interfaces(RADIO))).toBe('unidentified')
  })
})
