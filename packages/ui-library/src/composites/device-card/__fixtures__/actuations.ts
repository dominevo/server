/**
 * Invented actuations for the card's History view. Times sit before the
 * ui:shots frozen clock (2026-10-09 09:31 UTC) so the relative labels stay put.
 */
import type { DeviceTransition, TransitionFire } from '@dominevo/types'

export const ACTUATION_FIXTURE_DEVICE_ID = 201

const FROZEN = Date.UTC(2026, 9, 9, 9, 31)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const user = {
  kind: 'user',
  userId: 'u-ada',
  username: 'Ada',
  credential: 'session',
} as const

function transition(
  id: string,
  ago: number,
  capName: string,
  field: string,
  from: DeviceTransition['from'],
  to: DeviceTransition['to'],
  outcome: DeviceTransition['outcome'],
  actor: DeviceTransition['actor'],
): DeviceTransition {
  return {
    id,
    deviceId: ACTUATION_FIXTURE_DEVICE_ID,
    at: FROZEN - ago,
    capName,
    field,
    from,
    to,
    outcome,
    actor,
  }
}

export const ACTUATION_FIXTURE_BLOCK_ID = 'fx11b152f9'

const trigger = {
  kind: 'addon',
  addonId: `core-block-${ACTUATION_FIXTURE_BLOCK_ID}`,
} as const

/** A command that names no status field: the row says the command and its outcome. */
function blockCommand(id: string, ago: number): DeviceTransition {
  return {
    ...transition(id, ago, 'switch', '*', null, null, 'ok', trigger),
    command: {
      commandId: id,
      method: 'toggle',
      args: {},
      requestedAt: FROZEN - ago,
    },
  }
}

/** An event the device fired itself (D1159): one press, or a burst with its count. */
function fired(id: string, ago: number, eventType: string, count: number): DeviceTransition {
  return {
    ...transition(id, ago, 'event-emitter', 'event', null, eventType, 'device', { kind: 'device' }),
    fire: { eventType, lastAt: FROZEN - ago + (count - 1) * 150, count },
  }
}

/** A lock operation: the device says who acted (a user of its own table, or nobody it knows). */
function lockOperation(
  id: string,
  ago: number,
  principal: NonNullable<TransitionFire['principal']>,
): DeviceTransition {
  return {
    ...transition(id, ago, 'event-emitter', 'event', null, 'lock-operation', 'device', {
      kind: 'device',
    }),
    fire: {
      eventType: 'lock-operation',
      lastAt: FROZEN - ago,
      count: 1,
      principal,
    },
  }
}

const keypad = { kind: 'lock-user', source: 'keypad' } as const

const FIRST_PAGE: readonly DeviceTransition[] = [
  blockCommand('fx-cmd-3', 3_000),
  blockCommand('fx-cmd-2', 4_000),
  blockCommand('fx-cmd-1', 5_000),
  lockOperation('fx-lock-named', 2 * MINUTE, {
    ...keypad,
    userRef: '3',
    name: 'Marco',
    method: 'pin',
  }),
  lockOperation('fx-lock-slot', 3 * MINUTE, {
    ...keypad,
    userRef: '7',
    name: null,
    method: 'fingerprint',
  }),
  lockOperation('fx-lock-bare', 4 * MINUTE, {
    ...keypad,
    userRef: null,
    name: null,
    method: 'manual',
  }),
  fired('fx-press', 6 * MINUTE, 'single', 1),
  fired('fx-knob', 7 * MINUTE, 'rotate_left', 12),
  transition('fx-fail', 10 * MINUTE, 'climate-control', 'target', 22, 30, 'failed', user),
  transition('fx-target', 2 * HOUR, 'climate-control', 'target', 28, 22, 'ok', user),
  transition('fx-mode', 5 * HOUR, 'climate-control', 'mode', 'auto', 'heat', 'ok', user),
  transition('fx-device', 20 * HOUR, 'climate-control', 'target', null, 21, 'device', {
    kind: 'device',
  }),
  transition('fx-night', 26 * HOUR, 'switch', 'on', true, false, 'ok', {
    kind: 'action',
    addonId: 'core-blocks',
    actionId: 'act-night',
    runId: 'run-9',
    automationId: 'auto-night',
  }),
]

const NEXT_PAGE: readonly DeviceTransition[] = [
  transition('fx-older', 4 * DAY, 'climate-control', 'mode', 'cool', 'auto', 'device', {
    kind: 'device',
  }),
]

export interface ActuationFixturePage {
  readonly transitions: readonly DeviceTransition[]
  readonly nextCursor: string | null
}

/** One page of `deviceTransitions.listTransitions`, keyed by cursor. */
export function actuationFixturePage(cursor: string | undefined): ActuationFixturePage {
  if (cursor === 'more') return { transitions: NEXT_PAGE, nextCursor: null }
  return { transitions: FIRST_PAGE, nextCursor: 'more' }
}
