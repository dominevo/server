/**
 * Pure Matter EVENT decoder. A Matter event is something that happened once
 * (a keypad unlock, a button press), unlike an attribute, which is a state that
 * can be re-read. It maps onto the `event-emitter` cap: a token (`eventType`)
 * plus a small `data` record. No matter.js import — plain decoded payloads in,
 * plain tokens out, so it is unit-testable (mirrors `matter-attr-decode.ts`).
 *
 * An event this decoder does not map is returned as `dropped` WITH a reason: the
 * caller logs it (D391 — a branch that drops work names why), it never vanishes.
 */

import type { DevicePrincipal, DevicePrincipalMethod } from '@dominevo/types'
import { MatterClusterId } from './matter-cluster-mapping.js'

/** DoorLock event ids. */
export const DoorLockEventId = {
  DoorLockAlarm: 0x00,
  DoorStateChange: 0x01,
  LockOperation: 0x02,
  LockOperationError: 0x03,
  LockUserChange: 0x04,
} as const

/** Switch event ids. */
export const SwitchEventId = {
  SwitchLatched: 0x00,
  InitialPress: 0x01,
  LongPress: 0x02,
  ShortRelease: 0x03,
  LongRelease: 0x04,
  MultiPressOngoing: 0x05,
  MultiPressComplete: 0x06,
} as const

/**
 * Who a lock operation names, before the user's NAME is looked up: the name lives in
 * the device's own user cache, never in the event. Only a type and an index are read
 * from the credentials - a PIN or a template is never part of an event.
 */
export type LockPrincipalDraft = Omit<DevicePrincipal, 'name'>

export interface DecodedMatterEvent {
  readonly kind: 'event'
  /** The `event-emitter` token. Stable, kebab-case. */
  readonly eventType: string
  /** Serialisable detail (operation source, user index, press count…). */
  readonly data: Readonly<Record<string, string | number | boolean | null>>
  /** Who the lock says did it (a lock operation or its refusal), without the name. */
  readonly principal?: LockPrincipalDraft
}

/**
 * DoorLock.LockUserChange: the lock's user table changed. Not an access event: it only
 * says the cached name of `userIndex` may be stale (`null` = every user).
 */
export interface DecodedLockUserChange {
  readonly kind: 'user-change'
  readonly userIndex: number | null
  /** The USER was cleared or added (not a credential, not an edit): the slot changed hands. */
  readonly holderChanged?: true
}

export interface DroppedMatterEvent {
  readonly kind: 'dropped'
  /** Why nothing was emitted. Logged by the caller. */
  readonly reason: string
}

export type MatterEventDecoding = DecodedMatterEvent | DecodedLockUserChange | DroppedMatterEvent

/** DoorLock.LockDataTypeEnum `UserIndex`. */
const LOCK_DATA_USER = 2
/** DoorLock.DataOperationTypeEnum `Add` and `Clear`; `Modify` (2) is the same person. */
const SLOT_CHANGED_HANDS: ReadonlySet<number | null> = new Set([0, 1])

/** Every token a DoorLock endpoint can fire — the `event-emitter` vocabulary. */
export const LOCK_EVENT_TYPES: readonly string[] = [
  'locked',
  'unlocked',
  'unlatched',
  'user-event',
  'operation-error',
  'door-opened',
  'door-closed',
  'door-jammed',
  'door-forced-open',
  'door-ajar',
  'alarm-jammed',
  'alarm-factory-reset',
  'alarm-radio-power-cycled',
  'alarm-wrong-code-lockout',
  'alarm-tamper',
  'alarm-forced-open',
  'alarm-door-ajar',
  'alarm-forced-user',
]

/** Every token a Switch endpoint can fire. `multi-press-N` is open-ended. */
export const SWITCH_EVENT_TYPES: readonly string[] = [
  'latched',
  'initial-press',
  'long-press',
  'short-release',
  'long-release',
  'double-press',
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function num(payload: Record<string, unknown>, key: string): number | null {
  const v = payload[key]
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'bigint') return Number(v)
  return null
}

/** DoorLock.OperationSourceEnum. */
const OPERATION_SOURCE: ReadonlyMap<number, string> = new Map([
  [0, 'unspecified'],
  [1, 'manual'],
  [2, 'remote'],
  [3, 'keypad'],
  [4, 'auto'],
  [5, 'button'],
  [6, 'schedule'],
  [7, 'remote'],
  [8, 'rfid'],
  [9, 'biometric'],
])

/** The user index Matter uses for "every user" in a LockUserChange. */
const ALL_USERS_INDEX = 0xfffe

/** DoorLock.CredentialTypeEnum -> how the person identified. */
const CREDENTIAL_METHOD: ReadonlyMap<number, { method: DevicePrincipalMethod; token: string }> =
  new Map([
    [0, { method: 'pin', token: 'programming-pin' }],
    [1, { method: 'pin', token: 'pin' }],
    [2, { method: 'rfid', token: 'rfid' }],
    [3, { method: 'fingerprint', token: 'fingerprint' }],
    [4, { method: 'finger-vein', token: 'finger-vein' }],
    [5, { method: 'face', token: 'face' }],
  ])

/** OperationSource -> method, when the event names no credential. */
const SOURCE_METHOD: ReadonlyMap<string, DevicePrincipalMethod> = new Map([
  ['manual', 'manual'],
  ['button', 'manual'],
  ['remote', 'remote'],
  ['keypad', 'pin'],
  ['rfid', 'rfid'],
  ['biometric', 'biometric'],
  ['auto', 'auto'],
  ['schedule', 'schedule'],
])

/**
 * The principal of a lock operation: the user slot (`userIndex`, stringified) and how
 * they identified - the first credential's TYPE when the lock named one, else the
 * operation source. Never the credential itself.
 */
function lockPrincipal(p: Record<string, unknown>, source: string): LockPrincipalDraft {
  const userIndex = num(p, 'userIndex')
  const credentials = Array.isArray(p['credentials']) ? p['credentials'] : []
  const first: unknown = credentials[0]
  const credentialType = isRecord(first) ? num(first, 'credentialType') : null
  const credential = credentialType === null ? undefined : CREDENTIAL_METHOD.get(credentialType)
  return {
    kind: 'lock-user',
    userRef: userIndex === null ? null : String(userIndex),
    method: credential?.method ?? SOURCE_METHOD.get(source) ?? 'unknown',
    source: credential !== undefined ? `credential:${credential.token}` : `operation:${source}`,
  }
}

/** DoorLock.LockOperationTypeEnum → token. */
const LOCK_OPERATION: ReadonlyMap<number, string> = new Map([
  [0, 'locked'],
  [1, 'unlocked'],
  [2, 'user-event'],
  [3, 'user-event'],
  [4, 'unlatched'],
])

/** DoorLock.OperationErrorEnum. */
const OPERATION_ERROR: ReadonlyMap<number, string> = new Map([
  [0, 'unspecified'],
  [1, 'invalid-credential'],
  [2, 'disabled-user-denied'],
  [3, 'restricted'],
  [4, 'insufficient-battery'],
])

/** DoorLock.AlarmCodeEnum → token. */
const ALARM_CODE: ReadonlyMap<number, string> = new Map([
  [0, 'alarm-jammed'],
  [1, 'alarm-factory-reset'],
  [3, 'alarm-radio-power-cycled'],
  [4, 'alarm-wrong-code-lockout'],
  [5, 'alarm-tamper'],
  [6, 'alarm-forced-open'],
  [7, 'alarm-door-ajar'],
  [8, 'alarm-forced-user'],
])

/** DoorLock.DoorStateEnum for DoorStateChange: open / closed are events, the rest are faults. */
function doorStateToken(doorState: number): string | null {
  if (doorState === 0) return 'door-opened'
  if (doorState === 1) return 'door-closed'
  return null
}

function decodeLockEvent(eventId: number, p: Record<string, unknown>): MatterEventDecoding {
  switch (eventId) {
    case DoorLockEventId.LockOperation: {
      const type = num(p, 'lockOperationType')
      const token = type === null ? undefined : LOCK_OPERATION.get(type)
      if (token === undefined) return { kind: 'dropped', reason: `lock-operation type ${type}` }
      const source = num(p, 'operationSource')
      const sourceToken =
        (source !== null ? OPERATION_SOURCE.get(source) : undefined) ?? 'unspecified'
      return {
        kind: 'event',
        eventType: token,
        data: { source: sourceToken, userIndex: num(p, 'userIndex') },
        principal: lockPrincipal(p, sourceToken),
      }
    }
    case DoorLockEventId.LockOperationError: {
      const err = num(p, 'operationError')
      const source = num(p, 'operationSource')
      const sourceToken =
        (source !== null ? OPERATION_SOURCE.get(source) : undefined) ?? 'unspecified'
      return {
        kind: 'event',
        eventType: 'operation-error',
        data: {
          error: (err !== null ? OPERATION_ERROR.get(err) : undefined) ?? 'unspecified',
          source: sourceToken,
          userIndex: num(p, 'userIndex'),
        },
        principal: lockPrincipal(p, sourceToken),
      }
    }
    case DoorLockEventId.DoorLockAlarm: {
      const code = num(p, 'alarmCode')
      const token = code === null ? undefined : ALARM_CODE.get(code)
      if (token === undefined) return { kind: 'dropped', reason: `lock alarm code ${code}` }
      return { kind: 'event', eventType: token, data: {} }
    }
    case DoorLockEventId.DoorStateChange: {
      const state = num(p, 'doorState')
      const token = state === null ? null : doorStateToken(state)
      // Jammed / forced / ajar also fire DoorLockAlarm or the DoorState attribute.
      if (token === null)
        return {
          kind: 'dropped',
          reason: `door-state-change ${state} (attribute/alarm carries it)`,
        }
      return { kind: 'event', eventType: token, data: {} }
    }
    case DoorLockEventId.LockUserChange: {
      const userIndex = num(p, 'userIndex')
      return {
        kind: 'user-change',
        userIndex: userIndex === null || userIndex === ALL_USERS_INDEX ? null : userIndex,
        ...(userIndex !== null &&
        num(p, 'lockDataType') === LOCK_DATA_USER &&
        SLOT_CHANGED_HANDS.has(num(p, 'dataOperationType'))
          ? { holderChanged: true }
          : {}),
      }
    }
    default:
      return { kind: 'dropped', reason: `unknown DoorLock event 0x${eventId.toString(16)}` }
  }
}

function decodeSwitchEvent(eventId: number, p: Record<string, unknown>): MatterEventDecoding {
  switch (eventId) {
    case SwitchEventId.InitialPress:
      return {
        kind: 'event',
        eventType: 'initial-press',
        data: { position: num(p, 'newPosition') },
      }
    case SwitchEventId.LongPress:
      return { kind: 'event', eventType: 'long-press', data: { position: num(p, 'newPosition') } }
    case SwitchEventId.ShortRelease:
      return {
        kind: 'event',
        eventType: 'short-release',
        data: { position: num(p, 'previousPosition') },
      }
    case SwitchEventId.LongRelease:
      return {
        kind: 'event',
        eventType: 'long-release',
        data: { position: num(p, 'previousPosition') },
      }
    case SwitchEventId.SwitchLatched:
      return { kind: 'event', eventType: 'latched', data: { position: num(p, 'newPosition') } }
    case SwitchEventId.MultiPressComplete: {
      const count = num(p, 'totalNumberOfPressesCounted')
      if (count === null || count < 1)
        return { kind: 'dropped', reason: 'multi-press-complete without a count' }
      // A single press is already reported by initial-press / short-release.
      if (count === 1)
        return {
          kind: 'dropped',
          reason: 'multi-press-complete of 1 (initial-press already fired)',
        }
      return {
        kind: 'event',
        eventType: count === 2 ? 'double-press' : `multi-press-${count}`,
        data: { count, position: num(p, 'previousPosition') },
      }
    }
    case SwitchEventId.MultiPressOngoing:
      return {
        kind: 'dropped',
        reason: 'multi-press-ongoing (the complete event carries the count)',
      }
    default:
      return { kind: 'dropped', reason: `unknown Switch event 0x${eventId.toString(16)}` }
  }
}

/** Decode one event. Pure + total: an unmapped event is `dropped` with a reason. */
export function decodeMatterEvent(input: {
  readonly clusterId: number
  readonly eventId: number
  readonly value: unknown
}): MatterEventDecoding {
  const payload = isRecord(input.value) ? input.value : {}
  if (input.clusterId === MatterClusterId.DoorLock) return decodeLockEvent(input.eventId, payload)
  if (input.clusterId === MatterClusterId.Switch) return decodeSwitchEvent(input.eventId, payload)
  return {
    kind: 'dropped',
    reason: `no event mapping for cluster 0x${input.clusterId.toString(16)} event 0x${input.eventId.toString(16)}`,
  }
}
