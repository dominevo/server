import type { LockOperation, LockState } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type LockWorld, lockWorld, reading, seconds, silent } from './alarm-lock-world.js'

const FRONT = 11
const BACK = 12
const MINUTE = 60

let w: LockWorld

/** Lines about one lock, as `message/reason`. */
const skips = (id: number): readonly unknown[] =>
  w.lines
    .filter((l) => l.deviceId === id && l.message === 'alarm lock command not sent')
    .map((l) => l.meta['reason'])

/** The sequence a real bolt went through: it moves, meets something, and stops. */
async function jams(id: number): Promise<void> {
  w.moves(id, 'locking')
  await seconds(5)
  w.moves(id, 'unlocked')
  await seconds(1)
  w.moves(id, 'jammed')
}

/** A healthy lock: it runs and ends locked, and the outcome is confirmed. */
async function locks(id: number): Promise<void> {
  w.moves(id, 'locking')
  await seconds(3)
  w.moves(id, 'locked')
  await seconds(12)
}

/** An unlock with a code, as the lock itself reports it. */
const byCode = (at: number): LockOperation => ({
  operation: 'unlock',
  at,
  principal: { kind: 'lock-user', userRef: '1', name: null, method: 'pin', source: 'lock' },
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_800_000_000_000)
  w = lockWorld([FRONT, BACK])
})
afterEach(() => {
  w.keeper.stop()
  vi.useRealTimers()
})

describe('a lock that reads locked is never commanded', () => {
  const both = (state: 'locked' | 'unlocked'): void => {
    for (const id of [FRONT, BACK]) w.reads.set(id, reading(state))
  }

  it('on arm: nothing sent, no window of our own, nothing told, one line with the reason', async () => {
    both('locked')
    w.arm()
    await seconds(0)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
    await seconds(120)
    expect(w.sent).toEqual([])
    expect(w.told).toEqual([])
    expect(w.verdicts).toEqual([])
    expect([skips(FRONT), skips(BACK)]).toEqual([['locked'], ['locked']])
  })

  it('on arm: a lock that reads unlocked beside it is sent the command', async () => {
    w.reads.set(FRONT, reading('locked'))
    w.reads.set(BACK, reading('unlocked'))
    w.arm()
    await seconds(0)
    expect(w.sent.map((s) => s.deviceId)).toEqual([BACK])
  })

  it('at an interval: nothing sent and no window, one line each time', async () => {
    w.reads.set(FRONT, reading('locked'))
    w.minutes.set(FRONT, 15)
    w.keeper.sync(Date.now())
    w.phase = { mode: 'night', hold: false }
    w.keeper.sync(Date.now())
    await seconds(31 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(0)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
    expect(skips(FRONT)).toEqual(['locked', 'locked'])
  })

  it('after an opening: one that locked itself before the settle time is left alone', async () => {
    both('locked')
    w.arm()
    await seconds(60)
    w.sent.length = 0
    w.moves(FRONT, 'door-open')
    await seconds(5)
    w.moves(FRONT, 'unlocked')
    await seconds(4)
    w.moves(FRONT, 'locked')
    await seconds(60)
    expect(w.sentTo(FRONT)).toBe(0)
  })

  it('a fresh read that says locked counts, also with a stamp older than the last event', async () => {
    const before = Date.now()
    w.reads.set(FRONT, reading('locked', { changedAt: before }))
    w.minutes.set(FRONT, 15)
    w.phase = { mode: 'night', hold: false }
    w.keeper.sync(Date.now())
    await w.keeper.reconcile()
    await seconds(5)
    w.moves(FRONT, 'unlocked')
    // The unlock failed, and the provider put the old slice back.
    w.reads.set(FRONT, reading('locked', { changedAt: before }))
    await seconds(16 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(0)
    expect(skips(FRONT)).toEqual(['locked'])
  })

  it('a lock found open at an unknown time is open, whatever the time of the last event', async () => {
    w.minutes.set(FRONT, 15)
    w.phase = { mode: 'night', hold: false }
    w.keeper.sync(Date.now())
    await seconds(5)
    w.moves(FRONT, 'locked')
    w.reads.set(FRONT, reading('unlocked', { changedAt: 1 }))
    await w.keeper.reconcile()
    expect(w.saved).toContainEqual(
      expect.objectContaining({ deviceId: FRONT, state: 'unlocked', wasLocked: false }),
    )
  })

  it('a fresh read that cannot tell counts as unknown, also with a stamp older than the last event', async () => {
    const before = Date.now()
    w.minutes.set(FRONT, 15)
    w.phase = { mode: 'night', hold: false }
    w.keeper.sync(Date.now())
    await seconds(5)
    w.moves(FRONT, 'unlocked')
    w.reads.set(FRONT, reading(null, { changedAt: before }))
    await seconds(16 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(0)
    expect(skips(FRONT)).toEqual(['state-unknown'])
  })

  it('a lock no longer secured while it was being read gets no command', async () => {
    w.arm()
    w.covered = []
    await seconds(5)
    expect(w.sentTo(FRONT)).toBe(0)
    expect(skips(FRONT)).toEqual(['not-secured-by-this-mode'])
  })

  it('the state is read right before the send: a dropped event does not cause a command', async () => {
    w.reads.set(FRONT, reading('unlocked'))
    w.minutes.set(FRONT, 15)
    w.phase = { mode: 'night', hold: false }
    w.keeper.sync(Date.now())
    await w.keeper.reconcile()
    w.reads.set(FRONT, reading('locked', { changedAt: Date.now() }))
    await seconds(16 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(0)
  })
})

describe('a read that failed is tried once more', () => {
  const openedAndClosed = async (): Promise<void> => {
    w.reads.set(FRONT, reading('locked'))
    w.arm()
    await seconds(5)
    w.moves(FRONT, 'door-open')
    await seconds(2)
    w.moves(FRONT, 'unlocked')
    w.reads.set(FRONT, null)
    await seconds(11)
  }
  const arms = async (): Promise<void> => {
    w.reads.set(FRONT, null)
    w.arm()
    await seconds(1)
  }

  it.each([
    ['on arm', arms],
    ['after an opening', openedAndClosed],
  ])('%s: the second read answers, and the lock is locked', async (_name, begins) => {
    await begins()
    expect(w.sentTo(FRONT)).toBe(0)
    w.reads.set(FRONT, reading('unlocked', { changedAt: Date.now() }))
    await seconds(6)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it.each([
    ['on arm', arms],
    ['after an opening', openedAndClosed],
  ])('%s: the second read fails too, nothing is sent and nothing is read again', async (_name, begins) => {
    await begins()
    w.lines.length = 0
    await seconds(6)
    expect(skips(FRONT)).toEqual(['state-unknown'])
    w.reads.set(FRONT, reading('unlocked', { changedAt: Date.now() }))
    await seconds(120)
    expect(w.sentTo(FRONT)).toBe(0)
  })

  it('a device not known to be a lock gets the second read too', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'unplaced' }]
    await arms()
    w.reads.set(FRONT, reading('unlocked'))
    await seconds(6)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it('a disarm in between cancels it', async () => {
    await arms()
    w.disarm()
    w.reads.set(FRONT, reading('unlocked'))
    await seconds(60)
    expect(w.sentTo(FRONT)).toBe(0)
  })

  it('a change to a mode that does not secure it cancels it', async () => {
    await arms()
    w.optedOut = [FRONT]
    w.arm('home')
    w.reads.set(FRONT, reading('unlocked'))
    await seconds(60)
    expect(w.sentTo(FRONT)).toBe(0)
  })
})

describe('the other states', () => {
  const armedWithInterval = async (state: LockState | null): Promise<void> => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.reads.set(FRONT, reading(state))
    w.minutes.set(FRONT, 15)
    w.phase = { mode: 'night', hold: false }
    w.keeper.sync(Date.now())
    await seconds(16 * MINUTE)
  }

  it.each(['unlocked', 'unlocking', 'jammed'] as const)('%s: locked on arm', async (state) => {
    w.reads.set(FRONT, reading(state))
    w.arm()
    await seconds(0)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it.each([
    ['locked', 0],
    ['unlocked', 1],
  ] as const)('locking on arm is waited for: it ends %s, %i sent', async (ends, sent) => {
    w.reads.set(FRONT, reading('locking'))
    w.arm()
    await seconds(5)
    expect(w.sentTo(FRONT)).toBe(0)
    w.moves(FRONT, ends)
    await seconds(60)
    expect(w.sentTo(FRONT)).toBe(sent)
  })

  it('locking that never ends is sent the command of the arm after 45 seconds', async () => {
    w.reads.set(FRONT, reading('locking'))
    w.arm()
    await seconds(44)
    expect(w.sentTo(FRONT)).toBe(0)
    await seconds(2)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it('unknown, or a read that failed: not sent on arm, and said', async () => {
    w.reads.set(FRONT, reading(null))
    w.reads.set(BACK, null)
    w.arm()
    await seconds(120)
    expect(w.sent).toEqual([])
    expect([skips(FRONT), skips(BACK)]).toEqual([['state-unknown'], ['state-unknown']])
  })

  it('a failed read right before the send is unknown, whatever was read earlier', async () => {
    w.reads.set(FRONT, reading('unlocked'))
    w.minutes.set(FRONT, 15)
    w.phase = { mode: 'night', hold: false }
    w.keeper.sync(Date.now())
    await w.keeper.reconcile()
    w.reads.set(FRONT, null)
    await seconds(16 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(0)
    expect(skips(FRONT)).toEqual(['state-unknown'])
  })

  it('the interval sends to a lock that reads unlocked', async () => {
    await armedWithInterval('unlocked')
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it.each([
    ['locking', 'moving'],
    ['unlocking', 'moving'],
    ['jammed', 'jammed'],
    [null, 'state-unknown'],
    ['door-open', 'door-open'],
  ] as const)('the interval does not send to one that reads %s', async (state, reason) => {
    await armedWithInterval(state)
    expect(w.sentTo(FRONT)).toBe(0)
    expect(skips(FRONT)).toEqual([reason])
  })
})

describe('a lock that reads locked has no current failure', () => {
  it('says so when it is seen locked, also with nothing kept about it; not inside a jam', async () => {
    w.moves(FRONT, 'locked')
    expect(w.seenLocked).toEqual([FRONT])
    w.arm()
    await seconds(0)
    w.seenLocked.length = 0
    await jams(BACK)
    w.moves(BACK, 'locked')
    expect(w.seenLocked).not.toContain(BACK)
    await seconds(60)
    await w.keeper.reconcile()
    expect(w.seenLocked).toContain(BACK)
  })

  it('the old `locked` of one that does not answer says nothing about it (D1311)', async () => {
    w.arm()
    await seconds(0)
    w.reads.set(FRONT, silent('locked'))
    await seconds(120)
    await w.keeper.reconcile()
    expect(w.seenLocked).not.toContain(FRONT)
    w.reads.set(FRONT, reading('locked'))
    await w.keeper.reconcile()
    expect(w.seenLocked).toContain(FRONT)
  })
})

describe('on arm', () => {
  it('sends the command to every lock that is not locked, and says so once per lock', async () => {
    w.arm()
    await seconds(0)
    expect(w.sent.map((s) => s.deviceId)).toEqual([FRONT, BACK])
    const sent = w.lines.filter((l) => l.message === 'alarm lock command sent')
    expect(sent.map((l) => [l.deviceId, l.meta['why'], l.meta['state']])).toEqual([
      [FRONT, 'arm', 'unlocked'],
      [BACK, 'arm', 'unlocked'],
    ])
  })

  it('never with the door known to be open: the lock word, or a contact on the device', async () => {
    w.reads.set(FRONT, reading('door-open'))
    w.reads.set(BACK, reading('locked', { contactOpen: true }))
    w.arm()
    await seconds(120)
    expect(w.sent).toEqual([])
    expect(skips(FRONT)).toEqual(['door-open'])
    expect(skips(BACK)).toEqual(['door-open'])
  })

  it('locks a door that was open at the arm once it is closed', async () => {
    w.reads.set(FRONT, reading('door-open'))
    w.arm()
    await seconds(30)
    w.moves(FRONT, 'unlocked')
    await seconds(9)
    expect(w.sentTo(FRONT)).toBe(0)
    await seconds(2)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it('leaves out a lock the mode opted out, and says so', async () => {
    w.optedOut = [FRONT]
    w.arm()
    await seconds(0)
    expect(w.sent.map((s) => s.deviceId)).toEqual([BACK])
    expect(skips(FRONT)).toEqual(['secure-on-arm-off'])
  })

  it('a device the directory cannot place is a lock only when a read says so', async () => {
    w.covered = [
      { deviceId: FRONT, kind: 'unplaced' },
      { deviceId: BACK, kind: 'unplaced' },
      { deviceId: 13, kind: 'unplaced' },
      { deviceId: 14, kind: 'other' },
    ]
    w.reads.set(BACK, 'not-a-lock')
    w.reads.set(13, null)
    w.arm()
    await seconds(0)
    expect(w.sent.map((s) => s.deviceId)).toEqual([FRONT])
  })

  it('many locks: at most four commands wait for an answer at once', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => 100 + i)
    w = lockWorld(ids)
    for (const id of ids) w.answers.set(id, 'hang')
    w.arm()
    await seconds(1)
    expect(w.sent).toHaveLength(4)
    await seconds(46)
    expect(w.sent).toHaveLength(8)
  })
})

describe('after an opening', () => {
  beforeEach(async () => {
    w.arm()
    await seconds(0)
    await Promise.all([locks(FRONT), seconds(15)])
    w.sent.length = 0
  })

  it('locks again once the door has been closed for the settle time', async () => {
    w.moves(FRONT, 'door-open')
    await seconds(60)
    w.moves(FRONT, 'unlocked')
    await seconds(9)
    expect(w.sent).toEqual([])
    await seconds(2)
    expect(w.sent.map((s) => s.deviceId)).toEqual([FRONT])
  })

  it('a contact on the same device counts, for a lock that reads unlocked once it is closed', async () => {
    w.contact(FRONT, true)
    w.moves(FRONT, 'unlocked')
    await seconds(5)
    w.contact(FRONT, false)
    await seconds(11)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it('two openings in quick succession give one command, after the last close', async () => {
    w.contact(FRONT, true)
    w.moves(FRONT, 'unlocked')
    await seconds(2)
    w.contact(FRONT, false)
    await seconds(6)
    w.contact(FRONT, true)
    await seconds(6)
    expect(w.sent).toEqual([])
    w.contact(FRONT, false)
    await seconds(9)
    expect(w.sent).toEqual([])
    await seconds(30)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it('an event that was dropped is caught by the periodic read', async () => {
    w.reads.set(FRONT, reading('door-open', { changedAt: Date.now() }))
    await w.keeper.reconcile()
    await seconds(20)
    w.reads.set(FRONT, reading('unlocked', { changedAt: Date.now() }))
    await w.keeper.reconcile()
    await seconds(11)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it('nothing is sent once disarmed', async () => {
    w.minutes.set(FRONT, 15)
    w.keeper.sync(Date.now())
    w.moves(FRONT, 'door-open')
    await seconds(2)
    w.moves(FRONT, 'unlocked')
    await seconds(2)
    w.disarm()
    await seconds(60 * MINUTE)
    expect(w.sent).toEqual([])
    expect(skips(FRONT)).toEqual(['disarmed'])
  })

  it('a person who unlocks on purpose is not fought; the next opening is locked again', async () => {
    w.moves(FRONT, 'unlocked')
    await seconds(10 * MINUTE)
    expect(w.sent).toEqual([])
    w.moves(FRONT, 'door-open')
    await seconds(5)
    w.moves(FRONT, 'unlocked')
    await seconds(11)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it('the unlock that opened the door, read only once it is closed again, is not a purpose', async () => {
    const unlockedAt = Date.now()
    w.contact(FRONT, true)
    await seconds(5)
    w.contact(FRONT, false)
    // The lock's own event was dropped: its slice is first read now.
    w.reads.set(FRONT, reading('unlocked', { contactOpen: false, changedAt: unlockedAt }))
    await seconds(11)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it('an unlock right after the door closed is a purpose', async () => {
    w.contact(FRONT, true)
    await seconds(5)
    w.contact(FRONT, false)
    await seconds(3)
    w.moves(FRONT, 'unlocked')
    await seconds(5 * 60)
    expect(w.sentTo(FRONT)).toBe(0)
  })

  it('waits while an entry delay or a siren runs, and resumes when armed again', async () => {
    w.moves(FRONT, 'door-open')
    await seconds(1)
    w.moves(FRONT, 'unlocked')
    w.phase = { mode: 'night', hold: true }
    await seconds(120)
    expect(w.sent).toEqual([])
    w.phase = { mode: 'night', hold: false }
    w.keeper.sync(Date.now())
    await seconds(0)
    expect(w.sentTo(FRONT)).toBe(1)
  })
})

describe('at an interval', () => {
  it('is off unless the lock has one, and counts from the last command', async () => {
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(14 * MINUTE)
    expect([w.sentTo(FRONT), w.sentTo(BACK)]).toEqual([1, 1])
    await seconds(2 * MINUTE)
    expect([w.sentTo(FRONT), w.sentTo(BACK)]).toEqual([2, 1])
    await seconds(15 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(3)
  })

  it('the door rule holds, and a purposeful unlock restarts it', async () => {
    w.minutes.set(FRONT, 15)
    w.minutes.set(BACK, 15)
    w.reads.set(BACK, reading('locked'))
    w.arm()
    await seconds(10 * MINUTE)
    w.moves(BACK, 'unlocked')
    w.contact(FRONT, true)
    await seconds(14 * MINUTE)
    expect([w.sentTo(FRONT), w.sentTo(BACK)]).toEqual([1, 0])
    await seconds(2 * MINUTE)
    expect([w.sentTo(FRONT), w.sentTo(BACK)]).toEqual([1, 1])
  })

  it('a profile switch that changes the interval sends nothing now and counts from now', async () => {
    w.minutes.set(FRONT, 60)
    w.arm()
    await seconds(50 * MINUTE)
    w.minutes.set(FRONT, 15)
    w.keeper.sync(Date.now())
    await seconds(14 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(1)
    await seconds(2 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(2)
  })

  it('a lock the switched profile no longer secures gets nothing more', async () => {
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(MINUTE)
    w.optedOut = [FRONT]
    w.keeper.sync(Date.now())
    await seconds(60 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(1)
  })
})

describe('the outcome', () => {
  it('a jam is told at once, by lock, and only once', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(0)
    await jams(FRONT)
    expect(w.told).toEqual([{ deviceId: FRONT, reason: 'jammed' }])
    await seconds(120 * MINUTE)
    expect(w.told).toHaveLength(1)
  })

  it('no automatic command reaches a jammed lock until its state changes', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(0)
    await jams(FRONT)
    // The jam's own aftermath is not a change.
    await seconds(3)
    w.moves(FRONT, 'unlocked')
    await seconds(60 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(1)
    w.moves(FRONT, 'locked')
    await seconds(MINUTE)
    w.moves(FRONT, 'unlocked')
    await seconds(16 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(2)
  })

  it('the next arm tries a jammed lock again, and tells again', async () => {
    w.arm()
    await seconds(0)
    await jams(FRONT)
    w.arm('away')
    await seconds(0)
    expect(w.sentTo(FRONT)).toBe(2)
    await jams(FRONT)
    expect(w.told).toHaveLength(2)
  })

  it('names each way it can fail', async () => {
    w = lockWorld([1, 2, 3, 4])
    w.reads.set(4, reading('locked'))
    w.answers.set(1, 'refused')
    w.answers.set(2, 'hang')
    w.reads.set(1, reading('unlocked'))
    w.reads.set(3, reading('unlocked'))
    w.arm()
    await seconds(44)
    expect(w.told).toEqual([])
    await seconds(3)
    expect(w.told).toEqual([
      { deviceId: 1, reason: 'command-failed' },
      { deviceId: 2, reason: 'no-answer' },
      { deviceId: 3, reason: 'not-locked' },
    ])
  })

  it('repeats at the interval but tells the same problem once, until it is locked', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.reads.set(FRONT, reading('unlocked'))
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(46 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(4)
    expect(w.told).toHaveLength(1)
    w.moves(FRONT, 'locked')
    await seconds(16 * MINUTE)
    w.moves(FRONT, 'unlocked')
    await seconds(32 * MINUTE)
    expect(w.told).toHaveLength(2)
  })

  it('a jam after somebody locked it again is a new problem, and is told', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(0)
    await jams(FRONT)
    await seconds(20)
    // Inside the jam's own time: only a lock still locked after it counts.
    w.moves(FRONT, 'locked')
    await seconds(60)
    await w.keeper.reconcile()
    w.moves(FRONT, 'unlocked')
    const sent = w.sentTo(FRONT)
    while (w.sentTo(FRONT) === sent) await seconds(1)
    await jams(FRONT)
    expect(w.told).toHaveLength(2)
  })

  it('a command that keeps failing is told once', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.minutes.set(FRONT, 15)
    w.answers.set(FRONT, 'refused')
    w.arm()
    for (let minute = 0; minute < 50; minute += 1) {
      await seconds(MINUTE)
      await w.keeper.reconcile()
    }
    expect(w.sentTo(FRONT)).toBe(4)
    expect(w.told).toEqual([{ deviceId: FRONT, reason: 'command-failed' }])
  })

  it('a lock that says locked at once and unlocked later did not lock', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.arm()
    await seconds(1)
    w.moves(FRONT, 'locked')
    await seconds(49)
    w.moves(FRONT, 'unlocked')
    await seconds(10)
    expect(w.told).toEqual([{ deviceId: FRONT, reason: 'not-locked' }])
  })

  it('a lock operation the lock reports is its arrival, while its state still says locking', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.arm()
    await seconds(1)
    w.moves(FRONT, 'locking')
    await seconds(3)
    const operation: LockOperation = { operation: 'lock', at: Date.now(), principal: null }
    const held = w.reads.get(FRONT)
    if (held === undefined || held === null || held === 'not-a-lock') throw new Error('no lock')
    w.reads.set(FRONT, { ...held, operation })
    w.keeper.observe(FRONT, { operation }, Date.now())
    await seconds(9)
    expect(w.verdicts).toEqual([])
    await seconds(2)
    expect(w.verdicts).toEqual([{ deviceId: FRONT, verdict: 'locked' }])
    expect(w.told).toEqual([])
  })

  it('an arrival followed by a bolt that backs out is not locked', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.arm()
    await seconds(1)
    w.moves(FRONT, 'locking')
    await seconds(3)
    const operation: LockOperation = { operation: 'lock', at: Date.now(), principal: null }
    w.moves(FRONT, 'locking', { operation })
    await seconds(3)
    w.moves(FRONT, 'unlocked')
    await seconds(3)
    // It tries again: the operation it still carries is the one before.
    w.moves(FRONT, 'locking')
    await seconds(50)
    expect(w.verdicts).toEqual([{ deviceId: FRONT, verdict: 'not-locked' }])
  })

  it('locked before, and only locking since: not known, and nobody is told', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.reads.set(FRONT, reading('locked'))
    w.arm()
    await seconds(5)
    w.contact(FRONT, true)
    await seconds(5)
    w.contact(FRONT, false)
    await seconds(5)
    // It starts to lock by itself and never says more: the command leaves after the wait.
    w.moves(FRONT, 'locking')
    while (w.sentTo(FRONT) === 0) await seconds(1)
    await seconds(50)
    expect(w.verdicts).toEqual([])
    await seconds(8)
    expect(w.verdicts).toEqual([{ deviceId: FRONT, verdict: 'not-known' }])
    expect(w.told).toEqual([])
  })

  it('unlocked before, and only locking since: it did not lock', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.reads.set(FRONT, reading('unlocked'))
    w.arm()
    await seconds(1)
    w.moves(FRONT, 'locking')
    await seconds(48)
    expect(w.told).toEqual([{ deviceId: FRONT, reason: 'not-locked' }])
  })

  it('a door opened during the wait is not a failure: it is locked again once closed', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.arm()
    await seconds(5)
    w.moves(FRONT, 'door-open')
    await seconds(60)
    expect(w.told).toEqual([])
    w.moves(FRONT, 'unlocked')
    await seconds(11)
    expect(w.sentTo(FRONT)).toBe(2)
  })

  it('nobody is told about a command whose alarm was disarmed', async () => {
    w.reads.set(FRONT, reading('unlocked'))
    w.arm()
    await seconds(5)
    w.disarm()
    await seconds(60)
    expect(w.told).toEqual([])
  })
})

describe('whose move it was', () => {
  it('the whole locking, unlocked, jammed sequence is ours', async () => {
    w.arm()
    await seconds(0)
    const from = Date.now()
    await jams(FRONT)
    expect(w.isOwn(FRONT, 'locking', from)).toBe(true)
    expect(w.isOwn(FRONT, 'unlocked', from + 5_000)).toBe(true)
    expect(w.isOwn(FRONT, 'jammed', from + 6_000)).toBe(true)
    expect(w.isOwn(FRONT, 'unlocked', from - 1)).toBe(false)
    expect(w.isOwn(99, 'unlocked', from)).toBe(false)
  })

  it('an open door inside the window is a real opening', async () => {
    w.arm()
    await seconds(3)
    w.moves(FRONT, 'door-open')
    w.contact(BACK, true)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
    expect(w.isOwn(BACK, 'unlocked')).toBe(false)
    expect(w.isOwn(FRONT, 'unlocked', Date.now() - 1)).toBe(true)
  })

  it('only the words the command can cause are held; anything else counts', async () => {
    w.arm()
    await seconds(3)
    const at = Date.now()
    const held = (kind: string, state: string): boolean =>
      w.keeper.isOwnMove(FRONT, { kind, state, at })
    for (const word of ['locking', 'locked', 'unlocking', 'unlocked', 'jammed']) {
      expect(held('lock', word), word).toBe(true)
    }
    for (const [kind, state] of [
      ['lock', 'door-open'],
      ['lock', 'forced'],
      ['contact', 'open'],
      ['tamper', 'raised'],
      ['device-event', 'alarm-forced-open'],
      ['device-event', 'alarm-forced-user'],
      ['device-event', 'alarm-tamper'],
      ['device-event', 'alarm-wrong-code-lockout'],
      ['device-event', 'door-opened'],
      ['device-event', 'door-forced-open'],
      ['device-event', 'unlatched'],
      ['device-event', 'operation-error'],
      ['device-event', 'locking'],
    ] as const) {
      expect(held(kind, state), `${kind}/${state}`).toBe(false)
    }
    expect(w.keeper.isOwnMove(FRONT, null)).toBe(false)
  })

  it('of the events a lock sends, only locked, a jam and an unlock by nobody are held', async () => {
    w.arm()
    await seconds(3)
    const at = Date.now()
    const held = (state: string, byPerson = false): boolean =>
      w.keeper.isOwnMove(FRONT, { kind: 'device-event', state, at, byPerson })
    for (const word of ['locked', 'jammed', 'alarm-jammed', 'door-jammed', 'unlocked']) {
      expect(held(word), word).toBe(true)
    }
    expect(held('unlocked', true)).toBe(false)
    await seconds(120)
    expect(w.isOwn(FRONT, 'locked')).toBe(false)
    expect(
      w.keeper.isOwnMove(FRONT, { kind: 'device-event', state: 'locked', at: Date.now() }),
    ).toBe(false)
  })

  it('an unlock with a code inside the window is a person', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.arm()
    await seconds(3)
    w.moves(FRONT, 'unlocked', {
      operation: {
        operation: 'unlock',
        at: Date.now(),
        principal: {
          kind: 'lock-user',
          userRef: '1',
          name: null,
          method: 'pin',
          source: 'lock',
        },
      },
    })
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
    await seconds(60)
    expect(w.told).toEqual([])
  })

  it('an unlock with a code after a failure ends the window at once', async () => {
    w.arm()
    await seconds(0)
    await jams(FRONT)
    await seconds(10)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(true)
    const at = Date.now()
    await seconds(1)
    // The lock stamps the operation a moment after its state, and both are read later.
    w.moves(FRONT, 'unlocked', { changedAt: at, operation: byCode(at + 200) })
    expect(w.isOwn(FRONT, 'unlocked', at)).toBe(false)
  })

  it('an unlock with a code from before the command does not end the window', async () => {
    const before = Date.now()
    await seconds(5)
    w.arm()
    await seconds(0)
    w.moves(FRONT, 'unlocked', { operation: byCode(before) })
    expect(w.isOwn(FRONT, 'unlocked')).toBe(true)
  })

  it('the window ends: with the confirmed lock, or a minute after a failure', async () => {
    w.arm()
    await seconds(0)
    await Promise.all([locks(FRONT), jams(BACK)])
    await seconds(3)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
    expect(w.isOwn(BACK, 'unlocked')).toBe(true)
    await seconds(61)
    expect(w.isOwn(BACK, 'unlocked')).toBe(false)
  })

  it('a lock that never showed the bolt running is waited for 55 seconds, not longer', async () => {
    w.arm()
    await seconds(1)
    w.moves(FRONT, 'locked')
    await seconds(50)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(true)
    await seconds(6)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
  })

  it('a clock set back ends the window instead of keeping it open', async () => {
    w.arm()
    await seconds(0)
    await jams(FRONT)
    const back = Date.now() - 3_600_000
    vi.setSystemTime(back)
    await seconds(3)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
    vi.setSystemTime(back + 3_600_000 + 5_000)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
  })

  it('a clock set back during a command does not leave it running', async () => {
    w.arm()
    await seconds(3)
    vi.setSystemTime(Date.now() - 3_600_000)
    await seconds(5)
    expect(w.verdicts.map((v) => v.verdict)).toEqual(['not-known', 'not-known'])
    expect(w.told).toEqual([])
  })

  it('a clock set back does not put off a lock that is owed, and says so once per lock', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.arm()
    await seconds(60)
    w.moves(FRONT, 'door-open')
    await seconds(5)
    w.moves(FRONT, 'unlocked')
    await seconds(2)
    vi.setSystemTime(Date.now() - 3_600_000)
    await seconds(25)
    expect(w.sentTo(FRONT)).toBe(2)
    const said = w.lines.filter((l) => l.message.includes('clock was set back'))
    expect(said.map((l) => l.deviceId)).toEqual([FRONT])
  })

  it('a clock set back does not put off the interval', async () => {
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(60)
    vi.setSystemTime(Date.now() - 6 * 3_600_000)
    await w.keeper.reconcile()
    await seconds(16 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(2)
  })

  it('a door that opens after the clock was set back is still seen', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.arm()
    await seconds(0)
    await locks(FRONT)
    vi.setSystemTime(Date.now() - 3_600_000)
    w.moves(FRONT, 'door-open')
    await seconds(5)
    w.moves(FRONT, 'unlocked')
    await seconds(12)
    expect(w.sentTo(FRONT)).toBe(2)
  })

  it('a door that opens is still seen after its lock was read with a stamp of the old clock', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.arm()
    await seconds(0)
    await locks(FRONT)
    vi.setSystemTime(Date.now() - 3_600_000)
    await w.keeper.reconcile()
    await seconds(1)
    w.moves(FRONT, 'door-open')
    await seconds(5)
    w.moves(FRONT, 'unlocked')
    await seconds(12)
    expect(w.sentTo(FRONT)).toBe(2)
  })

  it('a clock set back does not keep a lock that jammed out for longer', async () => {
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(0)
    await jams(FRONT)
    vi.setSystemTime(Date.now() - 6 * 3_600_000)
    await seconds(60)
    w.moves(FRONT, 'locked')
    await seconds(MINUTE)
    w.moves(FRONT, 'unlocked')
    await seconds(16 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(2)
  })

  it('a clock set back does not make the quiet time after a restart longer', async () => {
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(60)
    w.restart()
    vi.setSystemTime(Date.now() - 6 * 3_600_000)
    await w.keeper.reconcile()
    await seconds(17 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(2)
  })

  it('a clock set back while the hub was down puts nothing off either', async () => {
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(60)
    w.keeper.stop()
    vi.setSystemTime(Date.now() - 6 * 3_600_000)
    w.restart()
    await seconds(17 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(2)
  })

  it('a restored window ends at its longest, whatever deadline was saved', async () => {
    const from = Date.now()
    w.answers.set(FRONT, 'hang')
    w.arm()
    await seconds(5)
    const far = from + 86_400_000
    w.saved = JSON.parse(
      JSON.stringify(w.saved, (key, value: unknown) =>
        key === 'deadline' || key === 'until' ? far : value,
      ),
    )
    w.restart()
    await seconds(20)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(true)
    await seconds(100)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
    expect(w.verdicts.map((v) => v.deviceId)).toContain(FRONT)
  })

  it('a restored window of a failure ends at its longest too', async () => {
    w.arm()
    await seconds(0)
    await jams(FRONT)
    const far = Date.now() + 86_400_000
    w.saved = JSON.parse(
      JSON.stringify(w.saved, (key, value: unknown) =>
        key === 'until' && value !== null ? far : value,
      ),
    )
    w.restart()
    await seconds(60)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(true)
    await seconds(60)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
  })
})

describe('mode change and restart', () => {
  it('a mode change locks the new mode, and does not repeat a command still running', async () => {
    w.answers.set(FRONT, 'hang')
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.arm()
    await seconds(5)
    w.covered = [
      { deviceId: FRONT, kind: 'lock' },
      { deviceId: BACK, kind: 'lock' },
    ]
    w.arm('away')
    await seconds(0)
    expect([w.sentTo(FRONT), w.sentTo(BACK)]).toEqual([1, 1])
    expect(skips(FRONT)).toEqual(['command-already-running'])
  })

  it('sends nothing for a minute after a restart, then one lock at a time', async () => {
    w.minutes.set(FRONT, 15)
    w.minutes.set(BACK, 15)
    w.arm()
    await seconds(10 * MINUTE)
    w.keeper.stop()
    w.sent.length = 0
    await seconds(60 * MINUTE)
    w.restart()
    await seconds(59)
    expect(w.sent).toEqual([])
    await seconds(10)
    expect(w.sent.map((s) => s.deviceId)).toEqual([FRONT, BACK])
    expect((w.sent[1]?.at ?? 0) - (w.sent[0]?.at ?? 0)).toBeGreaterThanOrEqual(5_000)
  })

  it('without anything owed a restart sends nothing at all', async () => {
    w.arm()
    await seconds(60)
    w.sent.length = 0
    w.restart()
    await seconds(60 * MINUTE)
    expect(w.sent).toEqual([])
  })

  it('a door open across a restart is still locked once it closes', async () => {
    w.arm()
    await seconds(60)
    w.moves(FRONT, 'door-open')
    w.restart()
    w.sent.length = 0
    await seconds(90)
    w.moves(FRONT, 'unlocked')
    await seconds(11)
    expect(w.sentTo(FRONT)).toBe(1)
  })

  it('a command cut by a restart is judged by reading, not sent again', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.answers.set(FRONT, 'hang')
    w.arm()
    await seconds(5)
    w.restart()
    w.reads.set(FRONT, reading('unlocked', { changedAt: Date.now() }))
    await seconds(62)
    expect(w.sentTo(FRONT)).toBe(1)
    expect(w.told).toEqual([{ deviceId: FRONT, reason: 'not-locked' }])
  })

  it('a jam survives the restart: no command, and not told twice', async () => {
    w.covered = [{ deviceId: FRONT, kind: 'lock' }]
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(0)
    await jams(FRONT)
    w.restart()
    await seconds(60 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(1)
    expect(w.told).toHaveLength(1)
  })

  it("the window survives the restart: the jam's late words are still ours", async () => {
    w.arm()
    await seconds(0)
    await jams(FRONT)
    w.restart()
    await seconds(10)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(true)
    expect(w.isOwn(FRONT, 'door-open')).toBe(false)
    await seconds(60)
    expect(w.isOwn(FRONT, 'unlocked')).toBe(false)
  })

  it('a deleted lock leaves nothing: no record, no read, no command', async () => {
    w.minutes.set(FRONT, 15)
    w.arm()
    await seconds(1)
    expect(w.keeper.known()).toEqual([FRONT, BACK])
    w.covered = [{ deviceId: BACK, kind: 'lock' }]
    w.keeper.forget(FRONT)
    expect(w.keeper.known()).toEqual([BACK])
    expect(JSON.stringify(w.saved)).not.toContain(`"deviceId":${FRONT}`)
    await seconds(60 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(1)
    expect(w.verdicts.map((v) => v.deviceId)).not.toContain(FRONT)
  })
})

describe('a lock that does not answer gets no command (D1311)', () => {
  it.each([
    'unlocked',
    'jammed',
    'locking',
    'locked',
  ] as const)('on arm, last known %s: read twice, nothing sent, one line with the reason', async (state) => {
    w.reads.set(FRONT, silent(state))
    w.reads.set(BACK, reading('locked'))
    w.arm()
    await seconds(120)
    expect(w.sentTo(FRONT)).toBe(0)
    expect(w.told).toEqual([])
    expect(skips(FRONT)).toEqual(['not-answering'])
  })

  it('one that answers at the second read is judged on what it says then', async () => {
    w.reads.set(FRONT, silent('locked'))
    w.reads.set(BACK, silent('unlocked'))
    w.arm()
    await seconds(1)
    w.reads.set(FRONT, reading('unlocked'))
    w.reads.set(BACK, reading('locked'))
    await seconds(10)
    expect(w.sentTo(FRONT)).toBe(1)
    expect(w.sentTo(BACK)).toBe(0)
  })

  it('one that answers later gets no late command for the arm', async () => {
    w.reads.set(FRONT, silent('unlocked'))
    w.arm()
    await seconds(30)
    w.reads.set(FRONT, reading('unlocked'))
    w.keeper.observe(FRONT, { state: 'unlocked', changedAt: Date.now() }, Date.now())
    await w.keeper.reconcile()
    await seconds(10 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(0)
  })

  it('at its interval: nothing while silent, the usual command once it answers', async () => {
    w.minutes.set(FRONT, 15)
    w.reads.set(FRONT, silent('unlocked'))
    w.arm()
    await seconds(16 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(0)
    w.reads.set(FRONT, reading('unlocked'))
    await seconds(16 * MINUTE)
    expect(w.sentTo(FRONT)).toBe(1)
  })
})
