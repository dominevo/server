/**
 * alarm-panel-model — the arm / Arm anyway / disarm control's decisions on the Alarm page, pure.
 *
 * The page is the admin's and the panel is the Notification Center's own, so there is ONE path: the `nc.*`
 * bridge. A refused arm comes back as a RESULT carrying an id, shown as "Not armed — open: …" with Arm anyway
 * bound to exactly that id. The state is the panel's live view; an unreadable panel is UNKNOWN, never
 * "disarmed" (D393), so Disarm stays reachable (D49).
 */
import type { AlarmArmMode, AlarmState } from '@dominevo/types'
import type { NcAlarmArmAnywayRejection, NcAlarmArmOutcome, NcAlarmLive, NcAlarmOpenDevice } from './alarm-wire.js'

export interface AlarmPanelInput {
  /** The panel's live view (`nc.getAlarmStatus`); null while unanswered or failed. */
  readonly live: NcAlarmLive | null
  /** Ms epoch the live view was fetched at; null without one. */
  readonly liveAt: number | null
  /** What the last arm / Arm anyway on this control came to. */
  readonly lastOutcome: NcAlarmArmOutcome | null
  /** Ms epoch that outcome arrived at. */
  readonly lastOutcomeAt: number | null
}

/** A refused arm the operator can still get past: the id Arm anyway sends. */
export interface AlarmRefusalView {
  readonly refusalId: string
  readonly blocking: readonly NcAlarmOpenDevice[]
}

/** A device an armed panel is ignoring. `name` may be empty: the page says "Device #id". */
export interface AlarmExcludedView {
  readonly deviceId: number
  readonly name: string
}

/** An input the armed panel ignores until the next disarm, and how many triggers were dropped since. */
export interface AlarmBypassedView {
  readonly ruleId: string
  readonly deviceId: number
  readonly name: string
  readonly dropped: number
}

export interface AlarmPanelModel {
  /** One arm button per mode the panel offers. */
  readonly modes: readonly AlarmArmMode[]
  /** The panel's state; null = UNKNOWN. */
  readonly state: AlarmState | null
  /** Armed, or on its way / going off: every state Disarm answers. */
  readonly armed: boolean
  readonly canArm: boolean
  readonly canDisarm: boolean
  readonly refusal: AlarmRefusalView | null
  /** Why the last arm was not honoured, if it was not (and the panel is not armed since). */
  readonly rejected: NcAlarmArmAnywayRejection | null
  /** The last arm named a mode outside its schedule: nothing was armed (and the panel is not armed since). */
  readonly outsideSchedule: boolean
  readonly excluded: readonly AlarmExcludedView[]
  readonly bypassed: readonly AlarmBypassedView[]
}

const ARMED_STATES: ReadonlySet<AlarmState> = new Set<AlarmState>([
  'armed_home',
  'armed_away',
  'armed_night',
  'armed_vacation',
  'armed_custom_bypass',
  'arming',
  'pending',
  'triggered',
])

/** Fetched AFTER the outcome arrived and reading armed: a fetch that STARTED before the arm can land after it. */
function liveCaughtUp(input: AlarmPanelInput, live: NcAlarmLive): boolean {
  if (input.lastOutcomeAt === null) return true
  if (input.liveAt === null || input.liveAt <= input.lastOutcomeAt) return false
  return live.state !== 'disarmed'
}

/**
 * The panel's OWN list wins once it has caught up with this control's last arm; right after an Arm anyway the
 * live snapshot still predates it and would blank the line the operator just earned, so the outcome holds until
 * the live view catches up (and is the fallback without one).
 */
function excludedOf(input: AlarmPanelInput, armed: boolean): readonly AlarmExcludedView[] {
  if (!armed) return []
  const outcome = input.lastOutcome
  const fromOutcome = outcome?.outcome === 'armed' || outcome?.outcome === 'arming'
  const live = input.live
  if (live !== null && (!fromOutcome || liveCaughtUp(input, live))) {
    return live.exclusions.map((x) => ({ deviceId: x.deviceId, name: x.name }))
  }
  if (fromOutcome) return outcome.excluded.map((d) => ({ deviceId: d.deviceId, name: d.name }))
  return []
}

export function alarmPanelModel(input: AlarmPanelInput): AlarmPanelModel {
  const live = input.live
  const state = live?.state ?? null
  const armed = state !== null && ARMED_STATES.has(state)
  const modes = live === null ? [] : [...live.availableModes]
  const outcome = input.lastOutcome
  return {
    modes,
    state,
    armed,
    canArm: state === 'disarmed' && modes.length > 0,
    // Unknown is reachable, and so is `disarming`: disarm is idempotent and a panel stuck there must be finishable.
    canDisarm: state === null || armed || state === 'disarming',
    // A refusal the panel has since moved past (armed from anywhere) is history; its Arm anyway would be `stale`.
    refusal:
      outcome?.outcome === 'refused' && !armed
        ? { refusalId: outcome.refusalId, blocking: outcome.blocking }
        : null,
    rejected: outcome?.outcome === 'rejected' && !armed ? outcome.reason : null,
    outsideSchedule: outcome?.outcome === 'outside-schedule' && !armed,
    excluded: excludedOf(input, armed),
    bypassed:
      !armed || live === null
        ? []
        : live.bypassedInputs.map((b) => ({ ruleId: b.ruleId, deviceId: b.deviceId, name: b.name, dropped: b.dropped })),
  }
}

/** The line a refused arm leaves on screen: one naming NO device gets its own words, never "open: " and nothing. */
export type AlarmRefusalLine =
  | { readonly kind: 'devices'; readonly devices: readonly NcAlarmOpenDevice[] }
  | { readonly kind: 'none' }

export function alarmRefusalLine(blocking: readonly NcAlarmOpenDevice[]): AlarmRefusalLine {
  return blocking.length === 0 ? { kind: 'none' } : { kind: 'devices', devices: blocking }
}

/** One arm attempt at a time: a second tap while one is in flight is dropped, so a double tap cannot turn `armed` into `rejected: used`. */
export interface AlarmFlight {
  current: boolean
}

export function claimFlight(lock: AlarmFlight): boolean {
  if (lock.current) return false
  lock.current = true
  return true
}
