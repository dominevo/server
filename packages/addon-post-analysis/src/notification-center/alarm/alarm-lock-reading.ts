/**
 * What the lock keeper reads off ONE lock (D1296): the state word, whether its door is KNOWN to
 * be open, and the last operation the lock reported.
 *
 * Separate from `alarm-openings.ts` on purpose: that table collapses a device to open / secure,
 * and the keeper has to tell `locking` from `jammed`, and a door from a bolt.
 *
 * Two authorities say "the door is open": the lock's own `door-open` word, and an open contact on
 * the same device. Neither saying it is NOT "closed" (D49): `doorKnownOpen: false` means only that
 * nobody says it is open. A `null` state is unknown: never read as locked, never as unlocked.
 */
import {
  EventFireSchema,
  type IScopedLogger,
  type LockOperation,
  LockOperationSchema,
  type LockState,
  LockStateSchema,
} from '@dominevo/types'
import { LOCK_OWN_EVENT_KIND } from './alarm-lock-words.js'
import { isNotAnswering } from './alarm-not-answering.js'

export interface NcAlarmLockReading {
  /** The lock's word, or `null` when it cannot be told. */
  readonly state: LockState | null
  /** The contact on the same device: open, closed, or `null` when it has none or cannot tell. */
  readonly contactOpen: boolean | null
  /** The slice's own change time; 0 = unknown. */
  readonly changedAt: number
  readonly operation: LockOperation | null
}

/** One read of a lock. `silent`: it does not answer (D1311), and this is only what it last told. */
export interface NcAlarmLockSighting extends NcAlarmLockReading {
  readonly silent?: true
}

/** What one sensor event says about a lock: only the half its kind carries. */
export type NcAlarmLockChange = Partial<NcAlarmLockReading>

type NcRuntimeSlices = Readonly<Record<string, unknown>>

function fieldOf(slice: unknown, field: string): unknown {
  if (slice === null || typeof slice !== 'object') return undefined
  return Object.entries(slice).find(([key]) => key === field)?.[1]
}

/** A provider's cold placeholder: nobody has read the device yet. */
function isPlaceholder(slice: unknown): boolean {
  return fieldOf(slice, 'lastChangedAt') === 0
}

function lockHalf(slice: unknown): Pick<NcAlarmLockReading, 'state' | 'changedAt' | 'operation'> {
  if (isPlaceholder(slice)) return { state: null, changedAt: 0, operation: null }
  const state = LockStateSchema.safeParse(fieldOf(slice, 'state'))
  const changedAt = fieldOf(slice, 'lastChangedAt')
  const operation = LockOperationSchema.safeParse(fieldOf(slice, 'lastOperation'))
  return {
    state: state.success ? state.data : null,
    changedAt: typeof changedAt === 'number' ? changedAt : 0,
    operation: operation.success ? operation.data : null,
  }
}

function contactHalf(slice: unknown): boolean | null {
  if (isPlaceholder(slice)) return null
  const open = fieldOf(slice, 'entryOpen')
  return typeof open === 'boolean' ? open : null
}

/** One device's runtime slices as a lock, or `null` when it has no lock slice: it is not a lock. */
export function alarmLockReadingFrom(runtime: NcRuntimeSlices): NcAlarmLockSighting | null {
  const lock = runtime['lock-control']
  if (lock === undefined) return null
  return {
    ...lockHalf(lock),
    contactOpen: contactHalf(runtime['contact']),
    ...(isNotAnswering(runtime) ? { silent: true } : {}),
  }
}

/** What a lock did, by the token of the event it sent. The unlatch is part of an unlock. */
const OPERATION_OF_EVENT: ReadonlyMap<string, LockOperation['operation']> = new Map([
  ['locked', 'lock'],
  ['unlocked', 'unlock'],
  ['unlatched', 'unlatch'],
])

/** The operation an event of the lock's own reports, or `null` for any other event. */
function operationHalf(slice: unknown): LockOperation | null {
  const fire = EventFireSchema.pick({
    eventType: true,
    timestamp: true,
    principal: true,
  }).safeParse(fieldOf(slice, 'lastEvent'))
  if (!fire.success) return null
  const operation = OPERATION_OF_EVENT.get(fire.data.eventType)
  if (operation === undefined) return null
  return { operation, at: fire.data.timestamp, principal: fire.data.principal ?? null }
}

/** The half of the reading one sensor event carries, or `null` for a kind that says nothing. */
export function alarmLockChangeFromSensorEvent(
  kind: string,
  value: Readonly<Record<string, unknown>> | null,
): NcAlarmLockChange | null {
  if (value === null) return null
  if (kind === 'lock') {
    const half = lockHalf(value)
    return half.state === null ? null : half
  }
  if (kind === LOCK_OWN_EVENT_KIND) {
    const operation = operationHalf(value)
    return operation === null ? null : { operation }
  }
  if (kind !== 'contact') return null
  const contactOpen = contactHalf(value)
  return contactOpen === null ? null : { contactOpen }
}

/** Does anybody SAY the door is open? `false` is not "closed". */
export function doorKnownOpen(reading: NcAlarmLockReading): boolean {
  return reading.state === 'door-open' || reading.contactOpen === true
}

/** `not-a-lock`: read, and it has no lock slice. */
export type NcAlarmLockRead = NcAlarmLockSighting | 'not-a-lock'

/** Read one device. A failed read is `null`, said once at debug under its id. */
export async function readAlarmLock(
  deviceId: number,
  loadRuntime: (deviceId: number) => Promise<NcRuntimeSlices>,
  logger: Pick<IScopedLogger, 'debug'>,
): Promise<NcAlarmLockRead | null> {
  try {
    return alarmLockReadingFrom(await loadRuntime(deviceId)) ?? 'not-a-lock'
  } catch (err) {
    logger.debug('lock read failed', { tags: { deviceId }, meta: { error: String(err) } })
    return null
  }
}
