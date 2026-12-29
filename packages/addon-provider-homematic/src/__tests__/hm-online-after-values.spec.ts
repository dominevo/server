/**
 * A Homematic device says it is online only after its values were read again (planning#1718): a
 * state from before an outage is never shown as fresh, and one that could not be read is not known.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  INTEGRATION_ID,
  valueEvent,
} from './hm-container-fold-harness.js'
import {
  batteryChild,
  batteryDevice,
  classicLock,
  doorLock,
  expectConfirmed,
  expectNotKnown,
  foldedLock,
  GROUPS,
  join,
  lockChild,
  motionChild,
  motionDevice,
  RADIO,
  shownAsFresh,
  source,
  WIRED,
} from './hm-interface-fixtures.js'
import { ccuComesBack, last, openSession } from './hm-session-harness.js'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  homematicFacades.clear()
  vi.useRealTimers()
})

const STATES = [
  {
    name: 'lock child',
    build: lockChild,
    cap: 'lock-control',
    field: 'state',
    old: 'locked',
    now: 'unlocked',
    before: doorLock('LOCKED'),
    after: doorLock('UNLOCKED'),
    unread: doorLock(null),
    news: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNLOCKED'),
    lost: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNKNOWN'),
  },
  {
    name: 'folded lock',
    build: foldedLock,
    cap: 'lock-control',
    field: 'state',
    old: 'locked',
    now: 'unlocked',
    before: doorLock('LOCKED'),
    after: doorLock('UNLOCKED'),
    unread: doorLock(null),
    news: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNLOCKED'),
    lost: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNKNOWN'),
  },
  {
    name: 'low battery',
    build: () => batteryChild(ADDRESS),
    cap: 'binary',
    field: 'on',
    old: false,
    now: true,
    before: batteryDevice(ADDRESS, RADIO, false),
    after: batteryDevice(ADDRESS, RADIO, true),
    unread: batteryDevice(ADDRESS, RADIO, null),
    news: valueEvent(`${ADDRESS}:0`, 'LOW_BAT', true),
    lost: valueEvent(`${ADDRESS}:0`, 'LOW_BAT', null),
  },
  {
    name: 'motion',
    build: motionChild,
    cap: 'motion',
    field: 'detected',
    old: false,
    now: true,
    before: motionDevice(false),
    after: motionDevice(true),
    unread: motionDevice(null),
    news: valueEvent(`${ADDRESS}:1`, 'MOTION', true),
    lost: valueEvent(`${ADDRESS}:1`, 'MOTION', null),
  },
  {
    name: 'classic lock',
    build: lockChild,
    cap: 'lock-control',
    field: 'state',
    old: 'locked',
    now: 'unlocked',
    before: classicLock(false),
    after: classicLock(true),
    unread: classicLock(null),
    news: valueEvent(ACTUATOR_CHANNEL, 'STATE', true),
    lost: valueEvent(ACTUATOR_CHANNEL, 'STATE', null),
  },
] as const

describe.each(STATES)('$name: online is said after the values were read', (c) => {
  /** A device that knew the old state, and a CCU that went away for good. */
  async function afterAnOutage() {
    const session = openSession(true, source([c.before]))
    await session.connect('a')
    const built = await join(session, c.build())
    expectConfirmed(built)
    session.ccu.reachable = false
    await session.connect('b')
    expect(built.device.online).toBe(false)
    return { session, built, shown: shownAsFresh(built, c.cap, c.field) }
  }

  it('on a new library: never online with the old state', async () => {
    const { session, built, shown } = await afterAnOutage()
    await ccuComesBack(session, [c.after])
    expectConfirmed(built)
    expect(shown.length).toBeGreaterThan(0)
    expect([...new Set(shown)]).toEqual([c.now])
  })

  it('on a change of connection with no outage: the old state is never confirmed again', async () => {
    const session = openSession(true, source([c.before]))
    await session.connect('a')
    const built = await join(session, c.build())
    session.ccu.found = [c.after]
    await session.connect('b')
    expectConfirmed(built)
    expect(built.h.runtime().getCapState(c.cap)).toMatchObject({ [c.field]: c.now })
  })

  it('on the same library: what it read while it reconnected comes first', async () => {
    const session = openSession(true, source([c.before]))
    await session.connect('a')
    const built = await join(session, c.build())
    for (const name of [RADIO, WIRED, GROUPS]) session.tell(name, 'RECONNECTING')
    const shown = shownAsFresh(built, c.cap, c.field)
    last(session).emit(c.news)
    session.tell(RADIO, 'CONNECTED')
    expectConfirmed(built)
    expect([...new Set(shown)]).toEqual([c.now])
  })

  it('a state that could not be read is not known now, until it is told', async () => {
    const { session, built, shown } = await afterAnOutage()
    await ccuComesBack(session, [c.unread])
    expectNotKnown(built)
    expect(shown).toEqual([])
    last(session).emit(c.news)
    expectConfirmed(built)
    expect([...new Set(shown)]).toEqual([c.now])
  })
})

describe.each(STATES)('$name: a live "unknown"', (c) => {
  it('is not vouched for from that moment, and is again once the state is told', async () => {
    const session = openSession(true, source([c.before]))
    await session.connect('a')
    const built = await join(session, c.build())
    expectConfirmed(built)
    last(session).emit(c.lost)
    expectNotKnown(built)
    last(session).emit(c.news)
    expectConfirmed(built)
    expect(built.h.runtime().getCapState(c.cap)).toMatchObject({ [c.field]: c.now })
  })
})

it('judging a device asks the library for it once, and for its entities once per library', async () => {
  const session = openSession(true, source([doorLock('LOCKED')]))
  await session.connect('a')
  await join(session, lockChild())
  const { facade } = last(session)
  const entities = vi.spyOn(facade, 'customEntities')
  const devices = vi.spyOn(facade, 'devices')
  homematicFacades.emitSnapshot(INTEGRATION_ID)
  homematicFacades.emitSnapshot(INTEGRATION_ID)
  expect(devices).toHaveBeenCalledTimes(2)
  expect(entities).not.toHaveBeenCalled()
  last(session).announce('deviceUpdated', doorLock('LOCKED'))
  expect(entities).toHaveBeenCalledTimes(1)
})

it('a lock the CCU itself does not know is not vouched for', async () => {
  const session = openSession(true, source([doorLock('UNKNOWN')]))
  await session.connect('a')
  expectNotKnown(await join(session, lockChild()))
})
