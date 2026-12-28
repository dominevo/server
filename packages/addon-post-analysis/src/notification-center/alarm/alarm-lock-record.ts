/**
 * One lock an armed alarm keeps locked (D1296), as an immutable record and pure transitions:
 * what a reading changes, what a command came to, and what may be sent next.
 *
 * No I/O, no timers, no clock of its own: `alarm-lock-keeper.ts` supplies all three.
 */
import {
  DEVICE_PRINCIPAL_METHODS_OF_A_PERSON,
  LOCK_OWN_EVENT_KIND,
  type NcAlarmLockVerdict,
} from './alarm-lock-words.js'
import type { NcAlarmLockChange, NcAlarmLockReading } from './alarm-lock-reading.js'
import { doorKnownOpen } from './alarm-lock-reading.js'
import { isKnownChangeTime, LockStateSchema } from '@dominevo/types'
import { z } from 'zod'

/** How long a door must have been closed before it is locked again. */
export const NC_LOCK_SETTLE_MS = 10_000
/** A read that failed right before a command is tried once more after this. */
export const NC_LOCK_REREAD_MS = 5_000
/** How long a command may take before its outcome is judged. */
export const NC_LOCK_ANSWER_MS = 45_000
/** How long a bolt that moved must stay `locked` before that counts. A jam arrives seconds later. */
export const NC_LOCK_CONFIRM_MS = 10_000
/** After a failed command, how long its own aftermath still does not press the alarm. */
export const NC_LOCK_AFTERMATH_MS = 60_000
/** How long a lock seen `locking` by itself may delay a command. */
const NC_LOCK_POSTPONE_MAX_MS = 45_000
/**
 * How long a lock that says `locked`, or `locking` and nothing more, without having shown that its
 * bolt arrived, is waited for. An ASSUMPTION, not a bound any lock promises: a correction was seen
 * about 50 seconds after a command, and one that comes later than this counts as the lock's own.
 */
export const NC_LOCK_LATE_REPORT_MS = 55_000
/** A stamp further ahead than this is from another clock, not a small difference between two. */
const NC_LOCK_STAMP_AHEAD_MS = 60_000
/** The longest one command can hold the lock's own moves, whatever the clock or a saved row says. */
export const NC_LOCK_HOLD_MAX_MS = NC_LOCK_LATE_REPORT_MS + NC_LOCK_AFTERMATH_MS

const DueSchema = z
  .object({
    at: z.number(),
    why: z.enum(['arm', 'opening']),
    since: z.number(),
    /** The read before it failed once already: the next failure ends it. */
    reread: z.boolean().default(false),
  })
  .readonly()

const WatchSchema = z
  .object({
    at: z.number(),
    why: z.enum(['arm', 'opening', 'interval']),
    deadline: z.number(),
    /** The lock did something after the command. */
    moved: z.boolean(),
    /** The lock itself showed the bolt running: `locking`, or a lock operation it reported. */
    ran: z.boolean(),
    lockedSince: z.number().nullable(),
    answered: z.boolean(),
    error: z.string().nullable(),
  })
  .readonly()

const HoldSchema = z
  .object({
    from: z.number(),
    /** The last command: the window's length is bounded from here. */
    at: z.number(),
    until: z.number().nullable(),
    brokenAt: z.number().nullable(),
  })
  .readonly()

export const NcAlarmLockRecordSchema = z
  .object({
    deviceId: z.number().int(),
    state: LockStateSchema.nullable(),
    contactOpen: z.boolean().nullable(),
    changedAt: z.number(),
    /** The last word it stood still on was `locked`: `locking` alone does not end that. */
    wasLocked: z.boolean(),
    /** Somebody SAID the door is open, and nobody has shown it closed since. */
    doorOpen: z.boolean(),
    /** The door opened: lock again once it is closed. */
    owed: z.boolean(),
    due: DueSchema.nullable(),
    /** The interval in minutes, and the instant it counts from. */
    minutes: z.number().nullable(),
    clockAt: z.number(),
    watch: WatchSchema.nullable(),
    /** While it covers an instant, the lock's own moves then are OURS and press nothing. */
    hold: HoldSchema.nullable(),
    /** After a jam: no automatic command. A change before this instant is still the jam's own. */
    jammedUntil: z.number().nullable(),
    /** The people were told about this problem. */
    told: z.boolean(),
    /** No automatic command before this (the quiet time after a restart). */
    quietUntil: z.number(),
  })
  .readonly()
export type NcAlarmLockRecord = z.infer<typeof NcAlarmLockRecordSchema>
export type NcAlarmLockWhy = z.infer<typeof WatchSchema>['why']

export function newLockRecord(
  deviceId: number,
  minutes: number | null,
  now: number,
): NcAlarmLockRecord {
  return {
    deviceId,
    state: null,
    contactOpen: null,
    changedAt: 0,
    wasLocked: false,
    doorOpen: false,
    owed: false,
    due: null,
    minutes,
    clockAt: now,
    watch: null,
    hold: null,
    jammedUntil: null,
    told: false,
    quietUntil: 0,
  }
}

/** What an observation meant, for the log. */
export type NcAlarmLockNote = 'door-opened-during-command' | 'unlocked-by-a-person'

export interface NcAlarmLockObserved {
  readonly record: NcAlarmLockRecord
  readonly note: NcAlarmLockNote | null
}

const UNLOCKING: ReadonlySet<string> = new Set(['unlock', 'unbolt', 'unlatch'])

function holdCovers(hold: NcAlarmLockRecord['hold'], at: number): boolean {
  if (hold === null || at < hold.from || at > hold.at + NC_LOCK_HOLD_MAX_MS) return false
  if (hold.until !== null && at > hold.until) return false
  return hold.brokenAt === null || at < hold.brokenAt
}

/** What a rule matched on the lock: the kind of event, and the word it moved to. */
export interface NcAlarmLockMove {
  readonly kind: string
  readonly state: string
  readonly at: number
  /** An event that names the credential of a person as its cause. */
  readonly byPerson?: boolean
}

/**
 * The ONLY words our command can cause: the bolt runs, arrives, meets something and backs out.
 * An allow list: an open door, tamper, a forced lock and any word not named here always count.
 */
const OWN_LOCK_WORDS: ReadonlySet<string> = new Set([
  'locking',
  'locked',
  'unlocking',
  'unlocked',
  'jammed',
])

/**
 * The same, for the events some locks send beside their state (`event-emitter`). An allow list
 * too: forced, tamper, a wrong code, a door and any token not named here always count.
 */
const OWN_LOCK_EVENTS: ReadonlySet<string> = new Set([
  'locked',
  'unlocked',
  'jammed',
  'alarm-jammed',
  'door-jammed',
])

function isOwnWord(move: NcAlarmLockMove): boolean {
  if (move.kind === 'lock') return OWN_LOCK_WORDS.has(move.state)
  if (move.kind !== LOCK_OWN_EVENT_KIND || !OWN_LOCK_EVENTS.has(move.state)) return false
  // Who did it matters for an unlock alone: some locks report the hub's own lock command as remote.
  return move.state !== 'unlocked' || move.byPerson !== true
}

/** Is this move of the lock the effect of our own command? */
export function isOwnLockMove(record: NcAlarmLockRecord, move: NcAlarmLockMove): boolean {
  return isOwnWord(move) && holdCovers(record.hold, move.at)
}

/**
 * The clock was set back: nothing this record waits for may be further away than when it was
 * written. A window from before its own command closes instead, or it would open again later.
 * The same record when nothing had to move. `quietMs`: the longest quiet time there can be.
 */
export function afterClockSetBack(
  record: NcAlarmLockRecord,
  now: number,
  quietMs: number,
): NcAlarmLockRecord {
  const { due, hold, jammedUntil } = record
  const next: NcAlarmLockRecord = {
    ...record,
    changedAt: Math.min(record.changedAt, now),
    clockAt: Math.min(record.clockAt, now),
    due:
      due !== null && due.since > now ? { ...due, since: now, at: now + due.at - due.since } : due,
    hold: hold !== null && now < hold.at ? null : hold,
    jammedUntil: jammedUntil === null ? null : Math.min(jammedUntil, now + NC_LOCK_ANSWER_MS),
    quietUntil: Math.min(record.quietUntil, now + quietMs),
  }
  const same =
    next.changedAt === record.changedAt &&
    next.clockAt === record.clockAt &&
    next.due === due &&
    next.hold === hold &&
    next.jammedUntil === jammedUntil &&
    next.quietUntil === record.quietUntil
  return same ? record : next
}

/** End a window that is open now, from `at` on: `at` may be earlier than what noticed it. */
function breakHold(record: NcAlarmLockRecord, at: number, now: number): NcAlarmLockRecord['hold'] {
  const hold = record.hold
  return hold !== null && holdCovers(hold, now)
    ? { ...hold, brokenAt: Math.max(hold.from, at) }
    : hold
}

/** Did a PERSON unlock it, with something only a person has, since our last command? */
function personUnlockedAt(
  record: NcAlarmLockRecord,
  change: NcAlarmLockChange,
  now: number,
): number | null {
  const operation = change.operation ?? null
  const since = record.watch?.at ?? (holdCovers(record.hold, now) ? record.hold?.at : undefined)
  if (operation === null || since === undefined || operation.at < since) return null
  if (!UNLOCKING.has(operation.operation)) return null
  const method = operation.principal?.method ?? 'unknown'
  return DEVICE_PRINCIPAL_METHODS_OF_A_PERSON.has(method) ? operation.at : null
}

function stoodLocked(before: boolean, state: NcAlarmLockRecord['state']): boolean {
  return state === null || state === 'locking' ? before : state === 'locked'
}

/** The merged reading, and whether the door is open after it. An older slice changes nothing. */
function merge(
  record: NcAlarmLockRecord,
  change: NcAlarmLockChange,
  now: number,
): NcAlarmLockRecord {
  // `1` is a state whose time nobody knows: it is accepted, and cannot be ordered.
  const stamp = isKnownChangeTime(change.changedAt) ? change.changedAt : 0
  // Stamped before the clock was set back: when it changed is not known any more.
  const at = stamp > now + NC_LOCK_STAMP_AHEAD_MS ? 0 : stamp
  const stale = at > 0 && at < record.changedAt
  const state = change.state === undefined || stale ? record.state : change.state
  // An open contact that stops answering has not closed.
  const contactOpen = change.contactOpen ?? (record.contactOpen === true ? true : null)
  const contact = change.contactOpen === undefined ? record.contactOpen : contactOpen
  const changedAt = stale ? record.changedAt : Math.max(at, record.changedAt)
  const reading: NcAlarmLockReading = { state, contactOpen: contact, changedAt, operation: null }
  // Closed is SHOWN, never assumed: `jammed` hides a door the lock only mirrors, and an unknown
  // word says nothing.
  const shown = contact === false || (state !== null && state !== 'jammed')
  const doorOpen = doorKnownOpen(reading) || (record.doorOpen && !shown)
  const wasLocked = stoodLocked(record.wasLocked, state)
  return { ...record, state, contactOpen: contact, changedAt, wasLocked, doorOpen }
}

function watchAfter(
  before: NcAlarmLockRecord,
  after: NcAlarmLockRecord,
  change: NcAlarmLockChange,
  now: number,
): NcAlarmLockRecord['watch'] {
  const watch = after.watch
  if (watch === null) return null
  const moved =
    watch.moved ||
    after.state === 'locking' ||
    (before.state !== null && after.state !== null && before.state !== after.state) ||
    after.changedAt > watch.at ||
    (change.operation?.at ?? 0) > watch.at
  const operation = change.operation ?? null
  const reportedAt = operation?.operation === 'lock' ? operation.at : 0
  const ran = watch.ran || after.state === 'locking' || reportedAt > watch.at
  // Some locks report the operation and never a new state: that operation is the arrival, as long
  // as `locking` is not a new attempt after it.
  const reported =
    after.state === 'locking' &&
    ((reportedAt > watch.at && reportedAt >= after.changedAt) ||
      (watch.lockedSince !== null &&
        before.state === 'locking' &&
        before.changedAt === after.changedAt))
  const arrived = reported || (moved && after.state === 'locked')
  return { ...watch, moved, ran, lockedSince: arrived ? (watch.lockedSince ?? now) : null }
}

/** Apply one reading, or the half of one an event carries. */
export function observeLock(
  before: NcAlarmLockRecord,
  change: NcAlarmLockChange,
  now: number,
): NcAlarmLockObserved {
  const merged = merge(before, change, now)
  if (merged.doorOpen && !before.doorOpen) {
    return {
      note: before.watch === null ? null : 'door-opened-during-command',
      record: {
        ...merged,
        owed: true,
        due: null,
        watch: null,
        hold: breakHold(before, now, now),
        jammedUntil: null,
        told: false,
      },
    }
  }
  if (merged.doorOpen) return { record: merged, note: null }

  const unlockedAt = personUnlockedAt(merged, change, now)
  if (unlockedAt !== null) {
    // The lock may stamp the operation a moment after the state it explains.
    const at = Math.min(
      now,
      unlockedAt,
      isKnownChangeTime(change.changedAt) ? change.changedAt : now,
    )
    return {
      note: 'unlocked-by-a-person',
      record: {
        ...merged,
        watch: null,
        // The arm's own command is not the person's to cancel; a later re-lock is.
        due: merged.due?.why === 'arm' ? merged.due : null,
        hold: breakHold(before, at, now),
        clockAt: now,
        jammedUntil: merged.state === 'jammed' ? merged.jammedUntil : null,
      },
    }
  }

  const closed = before.doorOpen
  const settled: NcAlarmLockRecord =
    closed && merged.owed
      ? {
          ...merged,
          owed: false,
          due: { at: now + NC_LOCK_SETTLE_MS, why: 'opening', since: now, reread: false },
        }
      : merged
  // An unlock from before the door closed, read only now, is how the door was opened: it is not
  // somebody asking to keep it unlocked.
  const old = settled.due?.why === 'opening' && settled.changedAt <= settled.due.since
  const byHand =
    !closed &&
    !old &&
    settled.watch === null &&
    before.state === 'locked' &&
    (settled.state === 'unlocked' || settled.state === 'unlocking') &&
    !holdCovers(settled.hold, now)
  if (byHand) {
    return {
      note: 'unlocked-by-a-person',
      record: {
        ...settled,
        // The arm's own command is not the person's to cancel; a later re-lock is.
        due: settled.due?.why === 'arm' ? settled.due : null,
        clockAt: now,
        jammedUntil: null,
      },
    }
  }
  const jamOver =
    settled.jammedUntil !== null &&
    now >= settled.jammedUntil &&
    settled.state !== null &&
    settled.state !== 'jammed' &&
    (settled.state === 'locked' || settled.state !== before.state)
  // Seen to become locked, once a jam's own time is over: the next failure is a new problem. A
  // lock that said `locked` all along showed nothing.
  const becameLocked =
    settled.watch === null &&
    settled.state === 'locked' &&
    (jamOver ||
      (settled.jammedUntil === null && before.state !== null && before.state !== 'locked'))
  const next: NcAlarmLockRecord = {
    ...settled,
    told: settled.told && !becameLocked,
    watch: watchAfter(before, settled, change, now),
    jammedUntil: jamOver ? null : settled.jammedUntil,
  }
  return { record: next, note: null }
}

/** What the running command came to, or `null` while it is too early to say. */
export function judgeLock(record: NcAlarmLockRecord, now: number): NcAlarmLockVerdict | null {
  const watch = record.watch
  if (watch === null) return null
  if (record.state === 'jammed' && watch.moved) return 'jammed'
  // The clock was set back: no deadline of this command means anything any more.
  if (now < watch.at) return 'not-known'
  const stayed = watch.lockedSince !== null && now - watch.lockedSince >= NC_LOCK_CONFIRM_MS
  if (stayed && watch.ran) return 'locked'
  if (now < watch.deadline) return null
  if (record.state === 'jammed') return 'jammed'
  const locked = record.state === 'locked' || watch.lockedSince !== null
  if (watch.error !== null && !(locked && watch.moved)) return 'command-failed'
  if (record.state === null || (!watch.answered && !(locked && watch.moved))) return 'no-answer'
  // It was locked, and `locking` is all it said since: nothing shows that it left.
  if (record.state === 'locking' && record.wasLocked && !locked) {
    return now < watch.at + NC_LOCK_LATE_REPORT_MS ? null : 'not-known'
  }
  if (!locked) return 'not-locked'
  // It says locked and nobody saw the bolt run: a lock that reports late still gets its say.
  if (!watch.ran && now < watch.at + NC_LOCK_LATE_REPORT_MS) return null
  // `locked` before and nothing since is no evidence that it is.
  return watch.moved ? 'locked' : 'not-known'
}

/** Close the running command with its verdict. */
export function finishLock(
  record: NcAlarmLockRecord,
  verdict: NcAlarmLockVerdict,
  now: number,
): NcAlarmLockRecord {
  const failed = verdict !== 'locked' && verdict !== 'not-known'
  const windowEnd = (record.watch?.at ?? now) + NC_LOCK_ANSWER_MS
  return {
    ...record,
    watch: null,
    hold:
      record.hold === null
        ? null
        : { ...record.hold, until: failed ? now + NC_LOCK_AFTERMATH_MS : now },
    jammedUntil:
      verdict === 'jammed' ? windowEnd : verdict === 'locked' ? null : record.jammedUntil,
    told: verdict !== 'locked' && record.told,
  }
}

/** Mark the command as sent at `now`. */
export function startLock(
  record: NcAlarmLockRecord,
  why: NcAlarmLockWhy,
  now: number,
): NcAlarmLockRecord {
  return {
    ...record,
    due: null,
    clockAt: now,
    // A command inside the aftermath of the last one keeps that window whole.
    hold: {
      from: record.hold !== null && holdCovers(record.hold, now) ? record.hold.from : now,
      at: now,
      until: null,
      brokenAt: null,
    },
    watch: {
      at: now,
      why,
      deadline: now + NC_LOCK_ANSWER_MS,
      moved: false,
      ran: false,
      lockedSince: null,
      answered: false,
      error: null,
    },
  }
}

export type NcAlarmLockSkip =
  | 'door-open'
  | 'not-answering'
  | 'locked'
  | 'state-unknown'
  | 'jammed'
  | 'moving'

export type NcAlarmLockStep =
  | { readonly kind: 'wait'; readonly until: number | null }
  | { readonly kind: 'send'; readonly why: NcAlarmLockWhy }
  | { readonly kind: 'skip'; readonly why: NcAlarmLockWhy; readonly reason: NcAlarmLockSkip }

const intervalAt = (record: NcAlarmLockRecord): number | null =>
  record.minutes === null ? null : record.clockAt + record.minutes * 60_000

/** What an ARMED alarm does with this lock now. */
export function nextLockStep(record: NcAlarmLockRecord, now: number): NcAlarmLockStep {
  if (record.watch !== null) return { kind: 'wait', until: null }
  const due = record.due
  const interval = intervalAt(record)
  const at = due?.at ?? interval
  if (at === null) return { kind: 'wait', until: null }
  const when = Math.max(at, record.quietUntil)
  if (now < when) return { kind: 'wait', until: when }
  const why: NcAlarmLockWhy = due?.why ?? 'interval'
  if (record.doorOpen) return { kind: 'skip', why, reason: 'door-open' }
  // For every reason: a command to a bolt that is already thrown can jam it and leave it open.
  if (record.state === 'locked') return { kind: 'skip', why, reason: 'locked' }
  if (record.state === null) return { kind: 'skip', why, reason: 'state-unknown' }
  if (why !== 'arm' && (record.jammedUntil !== null || record.state === 'jammed')) {
    return { kind: 'skip', why, reason: 'jammed' }
  }
  if (why === 'interval' && record.state !== 'unlocked') {
    return { kind: 'skip', why, reason: 'moving' }
  }
  if (record.state === 'locking' && now - when < NC_LOCK_POSTPONE_MAX_MS) {
    return { kind: 'wait', until: when + NC_LOCK_POSTPONE_MAX_MS }
  }
  return { kind: 'send', why }
}

/** The same command after one more read, or `null` when there is none left to wait for. */
export function rereadLock(record: NcAlarmLockRecord, now: number): NcAlarmLockRecord | null {
  const { due } = record
  if (due === null || due.reread || now < due.at || record.doorOpen) return null
  return { ...record, due: { ...due, at: now + NC_LOCK_REREAD_MS, reread: true } }
}

/** A skipped command is not owed any more; a door that is open owes the next one. */
export function skipLock(
  record: NcAlarmLockRecord,
  reason: NcAlarmLockSkip,
  now: number,
): NcAlarmLockRecord {
  return { ...record, due: null, clockAt: now, owed: record.owed || reason === 'door-open' }
}
