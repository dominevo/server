/**
 * Each Homematic device follows the interface of the CCU it is on (planning#1721), never the
 * session as a whole: one interface down takes its own devices, and one back brings only its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { deviceLink } from '../homematic-interface-link.js'
import { INTEGRATION_ID, valueEvent } from './hm-container-fold-harness.js'
import {
  type Built,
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
import { runLibraryChecks } from './hm-library-checks.js'
import { last, openSession } from './hm-session-harness.js'

/** The library asks them in this order. */
const ORDER = [RADIO, GROUPS, WIRED]
const SECOND = 1_000
/** Long enough for an interface that answers to say so. */
const ANSWER = 10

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
  const cutAll = (): void => ORDER.forEach((name) => session.away.add(name))
  /** Whether a device was ever shown offline, from now on. */
  const offlineShown = (built: Built): boolean[] => {
    const shown: boolean[] = []
    built.h.runtime().subscribe(() => void shown.push(!built.device.online))
    return shown
  }
  return {
    session,
    radio,
    wired,
    group,
    nowhere,
    online,
    cutAll,
    offlineShown,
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

describe('an outage as the library tells it: one interface at a time', () => {
  it('a short cut of everything: the others are not vouched for, then confirmed', async () => {
    const h = await house()
    runLibraryChecks(h.session, ORDER)
    h.cutAll()
    const shown = [h.offlineShown(h.wired), h.offlineShown(h.group)]
    await vi.advanceTimersByTimeAsync(15 * SECOND)
    expect(h.radio.device.online).toBe(false)
    expectNotKnown(h.wired)
    expectNotKnown(h.group)
    await vi.advanceTimersByTimeAsync(5 * SECOND)
    h.session.away.clear()
    await vi.advanceTimersByTimeAsync(20 * SECOND)
    // The library has reported nothing of these two, and never will.
    expectConfirmed(h.wired)
    expectConfirmed(h.group)
    expect(h.radio.device.online).toBe(false)
    await vi.advanceTimersByTimeAsync(60 * SECOND)
    expectConfirmed(h.radio)
    expect(shown.flat()).not.toContain(true)
  })

  it('a long cut of everything: offline, the integration too; each comes back by itself', async () => {
    const h = await house()
    runLibraryChecks(h.session, ORDER)
    h.cutAll()
    await vi.advanceTimersByTimeAsync(120 * SECOND)
    expect(h.online()).toEqual({ radio: false, wired: false, group: false, nowhere: false })
    expect(h.status()).toBe('disconnected')
    await vi.advanceTimersByTimeAsync(480 * SECOND)
    expect(h.online()).toEqual({ radio: false, wired: false, group: false, nowhere: false })
    h.session.away.clear()
    await vi.advanceTimersByTimeAsync(15 * SECOND)
    // The library, which gave the first one up, is at the second by now: those two are its own.
    expect(h.online()).toMatchObject({ radio: false, wired: true, nowhere: false })
    expect(h.status()).toBe('connected')
    expectConfirmed(h.wired)
    await vi.advanceTimersByTimeAsync(180 * SECOND)
    expectConfirmed(h.radio)
    expectConfirmed(h.group)
    expectConfirmed(h.nowhere)
  })

  it('only the first is away: the others are confirmed at once and stay so', async () => {
    const h = await house()
    h.session.away.add(RADIO)
    h.session.tell(RADIO, 'RECONNECTING')
    expectNotKnown(h.wired)
    await vi.advanceTimersByTimeAsync(ANSWER)
    expectConfirmed(h.wired)
    expectConfirmed(h.group)
    const shown = h.offlineShown(h.wired)
    await vi.advanceTimersByTimeAsync(600 * SECOND)
    expectConfirmed(h.wired)
    expect(shown).not.toContain(true)
    expect(h.radio.device.online).toBe(false)
  })

  it('one that goes away while the library waits for the first is noticed', async () => {
    const h = await house()
    h.session.away.add(RADIO)
    runLibraryChecks(h.session, ORDER)
    await vi.advanceTimersByTimeAsync(20 * SECOND)
    expectConfirmed(h.wired)
    h.session.away.add(WIRED)
    await vi.advanceTimersByTimeAsync(20 * SECOND)
    expectNotKnown(h.wired)
    expectConfirmed(h.group)
  })

  it('a push proves its own interface, not another one', async () => {
    const h = await house()
    h.cutAll()
    h.session.tell(RADIO, 'RECONNECTING')
    last(h.session).emit({
      ...valueEvent(`${ON_WIRE}:0`, 'LOW_BAT', true),
      dpId: `central-bidcos-wired:${ON_WIRE}:0:values:low_bat`.toLowerCase(),
      device: ON_WIRE,
    })
    expectConfirmed(h.wired)
    expectNotKnown(h.group)
  })

  it('a device the CCU cannot reach stays offline while its interface is in doubt', async () => {
    const h = await house(true)
    expect(h.wired.device.online).toBe(false)
    const shown = h.offlineShown(h.wired)
    h.session.tell(RADIO, 'RECONNECTING')
    await vi.advanceTimersByTimeAsync(60 * SECOND)
    expect(h.wired.device.online).toBe(false)
    expect(shown).not.toContain(false)
  })

  it('nobody asks any more once every interface is back, or the session ended', async () => {
    const h = await house()
    expect(vi.getTimerCount()).toBe(0)
    h.session.tell(RADIO, 'RECONNECTING')
    await vi.advanceTimersByTimeAsync(ANSWER)
    expect(vi.getTimerCount()).toBe(1)
    h.session.tell(RADIO, 'CONNECTED')
    await vi.advanceTimersByTimeAsync(30 * SECOND)
    expect(vi.getTimerCount()).toBe(0)
    h.session.tell(RADIO, 'RECONNECTING')
    await vi.advanceTimersByTimeAsync(ANSWER)
    await h.session.registry.shutdown()
    expect(vi.getTimerCount()).toBe(0)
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
