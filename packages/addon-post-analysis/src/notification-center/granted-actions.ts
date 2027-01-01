/**
 * Extracted from NotificationCenter (applyGrantedSnooze, applyGrantedAlarm, applyGrantedArmAnyway, applyGrantedBypassInput, runGrantedAction, applyGrantedAddonUpdate, applyGrantedServerUpdate, announceServerUpdate, announceAddonUpdate, runGrantedRunAction).
 * The class method forwards private state through {@link GrantedActionsHost}.
 */

import type {
  NcActionGrant,
  NcAddonUpdateGrant,
  NcAlarmArmAnywayGrant,
  NcAlarmBypassInputGrant,
  NcAlarmGrant,
  NcAlarmMoveGrant,
  NcActionRefusalWhy,
  NcRunActionGrant,
  NcServerUpdateGrant,
  NcAlertInvokeGrant,
  NcDeviceCommandGrant,
  NcDeviceFaultAckGrant,
  NcSnoozeGrant,
} from './action-token.js'
import { NcActionRefusedError } from './action-token.js'
import type { NcAddonUpdateOutcome, NcAddonUpdateReport } from './addon-update-apply.js'
import { addonUpdateSentence, pendingPackages } from './addon-update-apply.js'
import type {
  NcAlarmArmAnywayRejection,
  NcAlarmInputBypassRefusal,
} from './alarm/alarm-panel-device.js'
import { NcDispatcher, type NcSnoozeOwnerRead } from './dispatcher.js'
import { NcRuleActionRunner } from './rule-actions.js'
import type { NcRuleFireRef } from './rule-engine.js'
import { NcRuleStore } from './rule-store.js'
import { isSnoozeExempt, type ActionStepsOf } from './snooze-exempt.js'
import { NcSnoozeStore } from './snooze-store.js'
import { NcTextCatalog } from './text-catalog.js'
import type { IScopedLogger } from '@dominevo/types'
import { AlarmArmModeSchema, alarmPanelCapability, findVocabAction } from '@dominevo/types'
import type { NcAlarmPanelPort, NotificationCenterDeps } from './index.js'

/** The one cap whose `trigger` the combined alarm notification joins on. */
export const ALARM_PANEL_CAP: string = alarmPanelCapability.name
/**
 * What a pressed Arm anyway that did nothing tells the person holding the
 * phone — one sentence per reason the panel refused it.
 */
export const ARM_ANYWAY_REJECTION_COPY: Readonly<Record<NcAlarmArmAnywayRejection, string>> = {
  stale: 'The alarm changed since this notification — nothing was armed',
  expired: 'This button expired — arm again from the app',
  used: 'Already used',
  'unknown-refusal': 'This refusal is no longer current — arm again',
}
/** What a pressed mode button that did nothing tells the person holding the phone. */
export const ARM_REFUSAL_COPY: Readonly<Record<NcActionRefusalWhy, string>> = {
  'already-in-mode': 'The alarm is already in this mode — nothing was changed',
  'not-disarmed':
    'The alarm is no longer disarmed — change its mode from the app or from its latest notification',
  'outside-schedule': 'Outside the schedule of this mode — nothing was armed',
}
/** Something the mode covers is open: the refusal's own notification, with its Arm anyway, was sent. */
const ARM_BLOCKED_COPY = 'Something is open — nothing was armed, see the new notification'
/** What a pressed Bypass that did nothing tells the person holding the phone. */
export const BYPASS_INPUT_REFUSAL_COPY: Readonly<Record<NcAlarmInputBypassRefusal, string>> = {
  disarmed: 'The alarm is disarmed — nothing to bypass',
  stale: 'The alarm was re-armed since this notification — nothing was bypassed',
  full: 'Too many inputs are bypassed already — disarm to reset them',
}

export interface GrantedActionsHost {
  readonly actionRunner: NcRuleActionRunner | null
  actuateWithAttribution(input: {
    readonly deviceId: number
    readonly cap: string
    readonly method: string
    readonly args: Readonly<Record<string, unknown>>
    readonly origin?: NcRuleFireRef
  }): Promise<void>
  readonly alarmPanel: NcAlarmPanelPort | null
  announceAddonUpdate(
    grant: NcAddonUpdateGrant,
    sentence: 'started' | 'uptodate' | 'done' | 'partial' | 'unknown',
    vars: Readonly<Record<string, string>>,
    report?: NcAddonUpdateReport,
    count?: number,
  ): Promise<void>
  announceServerUpdate(
    grant: NcServerUpdateGrant,
    sentence: 'started' | 'restarting' | 'uptodate' | 'unknown' | 'failed',
    vars: Readonly<Record<string, string>>,
  ): Promise<void>
  applyGrantedAddonUpdate(grant: NcAddonUpdateGrant): Promise<void>
  applyGrantedAlarm(grant: NcAlarmGrant): Promise<void>
  applyGrantedArmAnyway(panel: NcAlarmPanelPort, grant: NcAlarmArmAnywayGrant): Promise<void>
  applyGrantedBypassInput(panel: NcAlarmPanelPort, grant: NcAlarmBypassInputGrant): Promise<void>
  applyGrantedServerUpdate(grant: NcServerUpdateGrant): Promise<void>
  applyGrantedAlertInvoke(grant: NcAlertInvokeGrant): Promise<void>
  applyGrantedDeviceFaultAck(grant: NcDeviceFaultAckGrant): Promise<void>
  applyGrantedDeviceCommand(grant: NcDeviceCommandGrant): Promise<void>
  applyGrantedSnooze(grant: NcSnoozeGrant): Promise<void>
  readonly deps: NotificationCenterDeps
  readonly dispatcher: NcDispatcher
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly rules: NcRuleStore
  runGrantedRunAction(grant: NcRunActionGrant): Promise<void>
  readonly actionStepsOf: ActionStepsOf
  readonly snoozes: NcSnoozeStore
  readonly texts: NcTextCatalog
}

/** Why a pressed silence names no person. */
export type NcSnoozePersonRefusal = 'several-people' | 'not-reached' | 'nobody' | 'unreadable'

export type NcSnoozePerson =
  | { readonly ok: true; readonly userId: string }
  | { readonly ok: false; readonly reason: NcSnoozePersonRefusal }

/** What a pressed silence that opened nothing tells the person holding the phone. */
export const SNOOZE_PERSON_REFUSAL_COPY: Readonly<Record<NcSnoozePersonRefusal, string>> = {
  'several-people':
    'This notification went to several people and the link cannot tell who pressed it — nothing was silenced. Silence it from the app',
  'not-reached': 'This notification was not sent to you — nothing was silenced',
  nobody: 'No phone of this group belongs to a person — nothing was silenced',
  unreadable: 'The destination could not be read — nothing was silenced',
}

/**
 * Whose window a pressed silence opens (planning#1557): only the person who pressed.
 *
 * A notification sent to one person's own target is that person's, as frozen at the mint: a tap
 * there identifies nobody and needs to. Through a GROUP the target is read at the press, so a
 * grant minted earlier follows the same rule: the person the phone's credential proved, when the
 * group reaches them; without one (a signed link), the only person behind the group's phones, and
 * when there are several the press is refused rather than guessed.
 */
export function snoozePersonOf(read: NcSnoozeOwnerRead, grant: NcSnoozeGrant): NcSnoozePerson {
  // A destination that cannot be read now is taken as the mint read it, unless the press claims
  // to be somebody else: that claim cannot be checked.
  if (!read.known) {
    return grant.presser === undefined || grant.presser === grant.userId
      ? { ok: true, userId: grant.userId }
      : { ok: false, reason: 'unreadable' }
  }
  const { people } = read
  if (people === undefined) return { ok: true, userId: grant.userId }
  if (grant.presser !== undefined) {
    return people.includes(grant.presser)
      ? { ok: true, userId: grant.presser }
      : { ok: false, reason: 'not-reached' }
  }
  const [only, ...others] = people
  if (only === undefined) return { ok: false, reason: 'nobody' }
  return others.length === 0 ? { ok: true, userId: only } : { ok: false, reason: 'several-people' }
}

/**
 * Open the window a snooze button granted.
 *
 * Personal, always, and the person is {@link snoozePersonOf}'s: the one the notification was
 * addressed to, or through a group the one who pressed — so the worst a forwarded
 * notification can do is silence the person it was already sent to.
 *
 * `summary: false`, deliberately, and this is the one place the app's
 * default is inverted. A window opened from the APP is a decision somebody
 * sat down to make ("silence the garden until 18:00"), and a digest of what
 * it hid is what makes that safe. A window opened from a lock screen is a
 * dismissal — answering it half an hour later with a summary of the
 * notifications it hid re-delivers exactly what the operator just said they
 * did not want.
 */
export async function applyGrantedSnooze(
  host: Pick<GrantedActionsHost, 'actionStepsOf' | 'logger' | 'snoozes'> & {
    readonly rules: Pick<NcRuleStore, 'get'>
    readonly dispatcher: Pick<NcDispatcher, 'snoozeOwnerOf'>
  },
  grant: NcSnoozeGrant,
): Promise<void> {
  // A grant that names no target was one person's: nothing to read.
  const read: NcSnoozeOwnerRead =
    grant.targetId === undefined
      ? { known: true }
      : await host.dispatcher.snoozeOwnerOf(grant.targetId)
  const person = snoozePersonOf(read, grant)
  if (!person.ok) {
    // Never a silent drop, and never somebody else's silence: the press opens nothing and says why.
    host.logger.info('snooze refused: the press names nobody', {
      tags: { deviceId: grant.deviceId },
      meta: {
        reason: person.reason,
        ruleId: grant.ruleId,
        targetId: grant.targetId,
        presser: grant.presser ?? null,
      },
    })
    throw new NcActionRefusedError(SNOOZE_PERSON_REFUSAL_COPY[person.reason])
  }
  const userId = person.userId
  const rule = host.rules.get(grant.ruleId)
  // The exemption is re-checked at REDEMPTION, not just at mint: a rule
  // edited into an alarm rule between the two must not be silenceable by a
  // token minted before the edit.
  if (rule !== null && isSnoozeExempt(rule, host.actionStepsOf)) {
    throw new Error(`"${grant.ruleName}" is an alarm rule and cannot be snoozed`)
  }
  // A subject window (planning#907) is about ONE value of ONE rule's addon event:
  // an addon event has no camera, so the window is rule-scoped and carries the
  // payload filter instead of a device.
  const snooze = await host.snoozes.create({
    userId,
    ...(grant.payloadMatch !== undefined
      ? { scope: 'rule' as const, ruleId: grant.ruleId, payloadMatch: grant.payloadMatch }
      : {
          // A camera window, because that is what the operator pointed at — the
          // rule is provenance (D133). A person silencing the cat on 102 does not
          // know which of their rules produced this notification.
          scope: 'device' as const,
          deviceId: grant.deviceId,
          ...(grant.classes !== undefined && grant.classes.length > 0
            ? { classes: grant.classes }
            : {}),
        }),
    durationMinutes: grant.minutes,
    global: false,
    summary: false,
  })
  host.logger.info('snooze opened from a notification button', {
    tags: { deviceId: grant.deviceId },
    meta: {
      snoozeId: snooze.id,
      by: userId,
      minutes: grant.minutes,
      classes: grant.classes ?? null,
      payloadMatch: grant.payloadMatch ?? null,
      ruleId: grant.ruleId,
    },
  })
}
/**
 * A mode button against the alarm as it is NOW (planning#1550). `arm()` starts a fresh machine: in
 * the mode it is already in it would restart the exit delay or end a siren, so that tap does
 * nothing; and a button offered on a disarmed alarm, which no phone unlocks for, runs only there.
 */
function refuseIdleOrStaleArm(
  host: GrantedActionsHost,
  panel: NcAlarmPanelPort,
  grant: Pick<NcAlarmMoveGrant, 'mode' | 'onlyFromDisarmed' | 'targetId'>,
): void {
  const state = panel.currentState()
  if (state === 'disarmed') return
  const why: NcActionRefusalWhy | null =
    panel.currentTarget() === `armed_${grant.mode ?? ''}`
      ? 'already-in-mode'
      : grant.onlyFromDisarmed === true
        ? 'not-disarmed'
        : null
  if (why === null) return
  host.logger.info('alarm mode button did nothing', {
    tags: { deviceId: panel.deviceId },
    meta: {
      reason: why,
      mode: grant.mode ?? null,
      state,
      targetId: grant.targetId ?? null,
    },
  })
  throw new NcActionRefusedError(ARM_REFUSAL_COPY[why], why)
}
/**
 * Arm from a button — IN-PROCESS, `panel.armWith`, never the cap: the outcome is a
 * result here, and the cap can only throw it. It also leaves no gap between the check above
 * and the panel's own: `onlyIfUnchanged` compares with the alarm as it is before `armWith` first waits.
 */
async function armFromButton(
  host: GrantedActionsHost,
  panel: NcAlarmPanelPort,
  grant: Pick<NcAlarmMoveGrant, 'mode' | 'onlyFromDisarmed' | 'targetId'>,
): Promise<void> {
  if (grant.mode === undefined) throw new Error('this button names no mode')
  refuseIdleOrStaleArm(host, panel, grant)
  const outcome = await panel.armWith(grant.mode, { onlyIfUnchanged: true })
  host.logger.info('alarm arm asked from a notification button', {
    tags: { deviceId: panel.deviceId },
    meta: { mode: grant.mode, outcome: outcome.outcome, targetId: grant.targetId ?? null },
  })
  switch (outcome.outcome) {
    case 'outside-schedule':
      throw new NcActionRefusedError(ARM_REFUSAL_COPY['outside-schedule'], 'outside-schedule')
    case 'refused':
      throw new NcActionRefusedError(ARM_BLOCKED_COPY)
    case 'rejected':
      // The alarm moved while the openings were read: the same answer a tap after that move gets.
      refuseIdleOrStaleArm(host, panel, grant)
      throw new NcActionRefusedError(ARM_ANYWAY_REJECTION_COPY[outcome.reason])
    case 'arming':
    case 'armed':
      return
  }
}
/** Arm or disarm the panel a button granted. Throws when the panel is gone —
 *  the plane turns that into the page that says so. */
export async function applyGrantedAlarm(
  host: GrantedActionsHost,
  grant: NcAlarmGrant,
): Promise<void> {
  const panel = host.alarmPanel
  if (panel === null) throw new Error('this node has no alarm panel')
  if (panel.deviceId !== grant.panelDeviceId) {
    // The panel was re-created between mint and tap. Refusing is the only
    // safe answer: a token minted for one panel must never move another.
    throw new Error('this button was minted for a different alarm panel')
  }
  // BEFORE the actuator check, deliberately: an Arm anyway never goes through
  // `actuate` — it is `panel.armAnyway(refusalId)` in-process (the cap has
  // no field for a refusal) — so a node with no actuator can still honour it.
  if (grant.action === 'arm-anyway') return host.applyGrantedArmAnyway(panel, grant)
  // In-process too: the alarm-panel cap has no notion of a rule's input.
  if (grant.action === 'bypass-input') return host.applyGrantedBypassInput(panel, grant)
  if (grant.action === 'arm') return armFromButton(host, panel, grant)
  if (host.deps.actuate === undefined) throw new Error('no actuator is wired on this node')
  // Through the SAME seam a rule's step takes: no `origin`, because nobody
  // is attributing this to a detection — a person pressed it.
  await host.actuateWithAttribution({
    deviceId: panel.deviceId,
    cap: ALARM_PANEL_CAP,
    method: grant.action,
    args: {},
  })
}
/**
 * The Arm anyway on a refusal notification — IN-PROCESS, `armAnyway(refusalId)`,
 * never the cap: `alarm-panel.arm` has no field for a refusal, and a plain
 * arm would simply be refused again.
 *
 * The token claim is already atomic and single-use; the panel adds its own
 * one-shot on the refusal, so a second phone's copy of the same button is
 * `used`. Every way it does nothing throws a sentence the page shows.
 */
export async function applyGrantedArmAnyway(
  host: GrantedActionsHost,
  panel: NcAlarmPanelPort,
  grant: NcAlarmArmAnywayGrant,
): Promise<void> {
  const outcome = await panel.armAnyway(grant.refusalId)
  switch (outcome.outcome) {
    case 'rejected':
      throw new NcActionRefusedError(ARM_ANYWAY_REJECTION_COPY[outcome.reason])
    case 'refused':
      // A NEW blocker. The new refusal's own notification — with its own
      // Arm anyway — has already been sent by `armAnyway`.
      throw new NcActionRefusedError('Something else is open now — see the new notification')
    case 'outside-schedule':
      throw new NcActionRefusedError(ARM_REFUSAL_COPY['outside-schedule'], 'outside-schedule')
    case 'arming':
    case 'armed':
      host.logger.info('alarm armed from a refusal notification (Arm anyway)', {
        tags: { deviceId: panel.deviceId },
        meta: {
          refusalId: grant.refusalId,
          outcome: outcome.outcome,
          excluded: outcome.excluded.length,
          targetId: grant.targetId ?? null,
        },
      })
      return
  }
}
/**
 * "Bypass this input until disarm", from a trigger notification — the (rule,
 * input) pair the grant froze, on the panel, in-process. The token is the
 * whole of the authority (D47), exactly as for the Disarm beside it; the
 * panel refuses a disarmed alarm and an arm session that is already over.
 */
export async function applyGrantedBypassInput(
  host: GrantedActionsHost,
  panel: NcAlarmPanelPort,
  grant: NcAlarmBypassInputGrant,
): Promise<void> {
  const outcome = panel.bypassInput({
    ruleId: grant.ruleId,
    ruleName: grant.ruleName,
    deviceId: grant.inputDeviceId,
    cameraId: grant.cameraId,
    notedAt: grant.notedAt,
  })
  if (outcome.outcome === 'refused') {
    throw new NcActionRefusedError(BYPASS_INPUT_REFUSAL_COPY[outcome.reason])
  }
  host.logger.info('alarm input bypassed from a notification button', {
    tags: { deviceId: grant.inputDeviceId },
    meta: {
      panelDeviceId: panel.deviceId,
      ruleId: grant.ruleId,
      rule: grant.ruleName,
      outcome: outcome.outcome,
      targetId: grant.targetId ?? null,
    },
  })
}
/**
 * Run the Action a spent token granted, through the Actions surface.
 *
 * The Action's own `enabled`-style gates are its own: a run the Actions
 * surface refuses (a `single`-mode Action already running, throttled by
 * `minDelaySec`, a full queue) is reported back as a failure, because the tap
 * asked for it. An Action in the default `restart` mode replaces the run in
 * flight, and the replaced run counts as a success. Throws when the Action did
 * not run to its end — the plane turns that into the page that says so.
 */
export async function runGrantedAction(
  host: GrantedActionsHost,
  grant: NcActionGrant,
): Promise<void> {
  switch (grant.kind) {
    case 'snooze':
      return host.applyGrantedSnooze(grant)
    case 'alarm':
      return host.applyGrantedAlarm(grant)
    case 'run-action':
      return host.runGrantedRunAction(grant)
    case 'addon-update':
      return host.applyGrantedAddonUpdate(grant)
    case 'server-update':
      return host.applyGrantedServerUpdate(grant)
    case 'alert-invoke':
      return host.applyGrantedAlertInvoke(grant)
    case 'device-fault-ack':
      return host.applyGrantedDeviceFaultAck(grant)
    case 'device-command':
      return host.applyGrantedDeviceCommand(grant)
  }
}

/**
 * Run the addon custom action an alert notification's button was minted for.
 *
 * Exactly the frozen `{addonId, action, input}` — no argument comes from the
 * request. A refusal or a throw from the addon propagates so the plane's line
 * says the run failed instead of reporting a spent token as success.
 */
export async function applyGrantedAlertInvoke(
  host: GrantedActionsHost,
  grant: NcAlertInvokeGrant,
): Promise<void> {
  const invoke = host.deps.invokeAddonAction
  if (invoke === undefined) throw new Error('no addon action runner is wired on this node')
  try {
    await invoke({
      addonId: grant.addonId,
      action: grant.invokeAction,
      ...(grant.invokeInput !== undefined ? { input: grant.invokeInput } : {}),
    })
  } catch (err) {
    host.logger.warn('alert action from a notification button failed', {
      meta: { addonId: grant.addonId, action: grant.invokeAction, error: String(err) },
    })
    throw err instanceof Error ? err : new Error(String(err))
  }
  host.logger.info('alert action run from a notification button', {
    meta: { addonId: grant.addonId, action: grant.invokeAction },
  })
}

/** What a person is told when the device answers a Confirm with something other than done. */
export const DEVICE_FAULT_ACK_REFUSAL_COPY: Readonly<Record<'not-active' | 'unsupported', string>> =
  {
    'not-active': 'The device no longer reports this fault - nothing was changed',
    unsupported: 'This fault cannot be confirmed from here - open the device to clear it',
  }

/**
 * Confirm the ONE fault a notification button was minted for, on the device the
 * grant froze: `error.acknowledgeFault({deviceId, faultCode})`. The integration
 * decides what confirming means; an answer other than `acknowledged` is a named
 * refusal the page shows (and a line), and a failed write propagates as a failure
 * - a spent token is never reported as success.
 */
export async function applyGrantedDeviceFaultAck(
  host: GrantedActionsHost,
  grant: NcDeviceFaultAckGrant,
): Promise<void> {
  const tags = { deviceId: grant.deviceId }
  const acknowledge = host.deps.acknowledgeDeviceFault
  if (acknowledge === undefined) throw new Error('no fault acknowledgement is wired on this node')
  let result: Awaited<ReturnType<typeof acknowledge>>
  try {
    result = await acknowledge({ deviceId: grant.deviceId, faultCode: grant.faultCode })
  } catch (err) {
    host.logger.warn('device fault confirm from a notification button failed', {
      tags,
      meta: { faultCode: grant.faultCode, error: String(err) },
    })
    throw err instanceof Error ? err : new Error(String(err))
  }
  if (result.outcome !== 'acknowledged') {
    host.logger.info('device fault confirm from a notification button did nothing', {
      tags,
      meta: { faultCode: grant.faultCode, outcome: result.outcome },
    })
    throw new NcActionRefusedError(DEVICE_FAULT_ACK_REFUSAL_COPY[result.outcome])
  }
  host.logger.info('device fault confirmed from a notification button', {
    tags,
    meta: { faultCode: grant.faultCode },
  })
}

/**
 * Run the ONE vocabulary action (D983) a notification button was minted for, on
 * the device the grant froze. Cap, method and arguments come from the action
 * index, never from the request; an id the index no longer knows, or an
 * unwired actuator, is a failure the page says so (a spent token is never
 * reported as success).
 */
export async function applyGrantedDeviceCommand(
  host: GrantedActionsHost,
  grant: NcDeviceCommandGrant,
): Promise<void> {
  const tags = { deviceId: grant.deviceId }
  if (host.deps.actuate === undefined) throw new Error('no actuator is wired on this node')
  const found = findVocabAction(grant.vocabActionId)
  if (found === undefined) {
    host.logger.warn('device command from a notification button names an unknown action', {
      tags,
      meta: { vocabActionId: grant.vocabActionId },
    })
    throw new Error(`'${grant.vocabActionId}' is not a vocabulary action`)
  }
  // This hub's own alarm: the cap would not say that nothing armed.
  const mode = AlarmArmModeSchema.safeParse(found.action.args?.['mode'])
  const panel = host.alarmPanel
  if (
    found.cap === ALARM_PANEL_CAP &&
    found.action.method === 'arm' &&
    panel?.deviceId === grant.deviceId &&
    mode.success
  ) {
    return armFromButton(host, panel, {
      mode: mode.data,
      ...(grant.targetId !== undefined ? { targetId: grant.targetId } : {}),
    })
  }
  try {
    await host.actuateWithAttribution({
      deviceId: grant.deviceId,
      cap: found.cap,
      method: found.action.method,
      args: found.action.args ?? {},
    })
  } catch (err) {
    host.logger.warn('device command from a notification button failed', {
      tags,
      meta: { vocabActionId: grant.vocabActionId, error: String(err) },
    })
    throw err instanceof Error ? err : new Error(String(err))
  }
  host.logger.info('device command run from a notification button', {
    tags,
    meta: { vocabActionId: grant.vocabActionId },
  })
}

/**
 * Apply the addon updates one notification was about.
 *
 * The whole shape of this method is the answer to "a button that reports
 * success for work it did not do":
 *
 *  1. **The cheap question first.** Ask the registry what is still out of
 *     date on that node. A read that FAILS changes nothing and says so — it
 *     is never read as "everything is current" and never as "apply the frozen
 *     list anyway".
 *  2. **Nothing to do is an outcome, not a success.** A frozen list the
 *     operator already applied (from the Addons page, from auto-update, or by
 *     tapping the copy of this notification that went to their other phone)
 *     produces one announcement and zero `updatePackage` calls.
 *  3. **The operator hears twice.** A background POST returns while the
 *     updates run for minutes, so the tap is acknowledged BEFORE the first
 *     apply and the verdict follows it. Tapping into silence is worse than no
 *     button.
 *
 * The announcements go back to `grant.targetId` — the delivery this button
 * was minted for, which is the only addressee a tap can honestly name (a tap
 * identifies nobody; same reasoning as the snooze grant's frozen `userId`).
 *
 * Throws only when NOTHING was applied and something went wrong, so the
 * plane's line says the run failed rather than reporting a spent token as a
 * success.
 */
export async function applyGrantedAddonUpdate(
  host: GrantedActionsHost,
  grant: NcAddonUpdateGrant,
): Promise<void> {
  const apply = host.deps.applyAddonUpdate
  const list = host.deps.listAddonUpdates
  if (apply === undefined || list === undefined) {
    throw new Error('no addon updater is wired on this node')
  }

  let updatable: readonly string[]
  try {
    updatable = await list(grant.nodeId)
  } catch (err) {
    host.logger.warn('addon update button changed nothing — could not read what needs updating', {
      meta: { nodeId: grant.nodeId, packages: grant.packages, error: String(err) },
    })
    await host.announceAddonUpdate(grant, 'unknown', { nodeId: grant.nodeId })
    throw err instanceof Error ? err : new Error(String(err))
  }

  const pending = pendingPackages(grant.packages, updatable)
  const skipped = grant.packages.filter((name) => !pending.includes(name))
  if (pending.length === 0) {
    host.logger.info('addon update button applied nothing — every package is already current', {
      meta: { nodeId: grant.nodeId, packages: grant.packages },
    })
    await host.announceAddonUpdate(
      grant,
      'uptodate',
      { nodeId: grant.nodeId },
      { requested: grant.packages.length, applied: [], skipped, failed: [] },
    )
    return
  }

  await host.announceAddonUpdate(
    grant,
    'started',
    { count: String(pending.length), nodeId: grant.nodeId },
    undefined,
    pending.length,
  )

  const applied: string[] = []
  const failed: string[] = []
  for (const packageName of pending) {
    try {
      const result = await apply({ packageName, nodeId: grant.nodeId })
      if (result.ok) {
        applied.push(packageName)
      } else {
        failed.push(packageName)
        host.logger.warn('addon update from a notification button failed', {
          meta: { nodeId: grant.nodeId, packageName, error: result.error },
        })
      }
    } catch (err) {
      failed.push(packageName)
      host.logger.warn('addon update from a notification button threw', {
        meta: { nodeId: grant.nodeId, packageName, error: String(err) },
      })
    }
  }

  const report: NcAddonUpdateReport = {
    requested: grant.packages.length,
    applied,
    skipped,
    failed,
  }
  host.logger.info('addon updates applied from a notification button', {
    meta: {
      nodeId: grant.nodeId,
      requested: report.requested,
      applied: applied.length,
      skipped: skipped.length,
      failed,
    },
  })
  await host.announceAddonUpdate(
    grant,
    addonUpdateSentence(report),
    {
      nodeId: grant.nodeId,
      applied: String(applied.length),
      skipped: String(skipped.length),
      failed: String(failed.length),
    },
    report,
    applied.length,
  )
  if (applied.length === 0 && failed.length > 0) {
    throw new Error(`no package updated on ${grant.nodeId} (${failed.join(', ')})`)
  }
}
/**
 * Stage the server update one notification was about.
 *
 * The shape matches the addon-update runner, with one extra constraint: the
 * **start announcement leaves BEFORE apply**. Applying the hub kills this
 * process; a tap that went into silence because the process died mid-apply
 * is worse than no button. The reboot itself is confirmed by the existing
 * `server-updated` event on reconnect — this method does not wait for it.
 *
 * Throws when nothing was staged and something went wrong, so the plane's
 * line says the run failed rather than reporting a spent token as a success.
 */
export async function applyGrantedServerUpdate(
  host: GrantedActionsHost,
  grant: NcServerUpdateGrant,
): Promise<void> {
  const apply = host.deps.applyServerUpdate
  const check = host.deps.checkServerUpdate
  if (apply === undefined || check === undefined) {
    throw new Error('no server updater is wired on this node')
  }

  let stillAvailable: boolean
  try {
    stillAvailable = await check(grant.nodeId)
  } catch (err) {
    host.logger.warn(
      'server update button changed nothing — could not read whether an update is still needed',
      { meta: { nodeId: grant.nodeId, error: String(err) } },
    )
    await host.announceServerUpdate(grant, 'unknown', { nodeId: grant.nodeId })
    throw err instanceof Error ? err : new Error(String(err))
  }

  if (!stillAvailable) {
    host.logger.info('server update button applied nothing — already current', {
      meta: { nodeId: grant.nodeId },
    })
    await host.announceServerUpdate(grant, 'uptodate', { nodeId: grant.nodeId })
    return
  }

  // BEFORE apply. The hub dies in apply; this sentence must already have
  // left. An agent (or a hub whose staging returns before restart) hears
  // `restarting` after.
  await host.announceServerUpdate(grant, 'started', { nodeId: grant.nodeId })

  let result: NcAddonUpdateOutcome
  try {
    result = await apply({ nodeId: grant.nodeId })
  } catch (err) {
    host.logger.warn('server update from a notification button threw', {
      meta: { nodeId: grant.nodeId, error: String(err) },
    })
    await host.announceServerUpdate(grant, 'failed', { nodeId: grant.nodeId })
    throw err instanceof Error ? err : new Error(String(err))
  }
  if (!result.ok) {
    host.logger.warn('server update from a notification button was refused', {
      meta: { nodeId: grant.nodeId, error: result.error },
    })
    await host.announceServerUpdate(grant, 'failed', { nodeId: grant.nodeId })
    throw new Error(result.error)
  }

  host.logger.info('server update staged from a notification button', {
    meta: { nodeId: grant.nodeId },
  })
  await host.announceServerUpdate(grant, 'restarting', { nodeId: grant.nodeId })
}
/**
 * One sentence about a server-update tap, to the target the notification
 * went to. Best-effort — `deliverAnnouncement` never throws — because an
 * announcement that failed must not turn a staging that HAPPENED into a run
 * the plane reports as failed.
 */
export async function announceServerUpdate(
  host: GrantedActionsHost,
  grant: NcServerUpdateGrant,
  sentence: 'started' | 'restarting' | 'uptodate' | 'unknown' | 'failed',
  vars: Readonly<Record<string, string>>,
): Promise<void> {
  const targetId = grant.targetId
  if (targetId === undefined) return
  await host.dispatcher.deliverAnnouncement({
    reason: `server-update-${sentence}`,
    targetId,
    title: host.texts.text({ key: 'action.server-update.title' }),
    body: host.texts.text({ key: `action.server-update.${sentence}`, vars }),
  })
}
/**
 * One sentence about an update tap, to the target the notification went to.
 *
 * Best-effort by construction — `deliverAnnouncement` never throws and never
 * retries — because an announcement that failed must not turn an update that
 * HAPPENED into a run the plane reports as failed.
 */
export async function announceAddonUpdate(
  host: GrantedActionsHost,
  grant: NcAddonUpdateGrant,
  sentence: 'started' | 'uptodate' | 'done' | 'partial' | 'unknown',
  vars: Readonly<Record<string, string>>,
  report?: NcAddonUpdateReport,
  count?: number,
): Promise<void> {
  const targetId = grant.targetId
  if (targetId === undefined) return
  const body = host.texts.text({
    key: `action.addon-update.${sentence}`,
    vars,
    ...(count !== undefined ? { count } : {}),
  })
  const failedNames = report?.failed ?? []
  await host.dispatcher.deliverAnnouncement({
    reason: `addon-update-${sentence}`,
    targetId,
    title: host.texts.text({ key: 'action.addon-update.title' }),
    body: failedNames.length > 0 ? `${body}\n${failedNames.join(', ')}` : body,
  })
}
export async function runGrantedRunAction(
  host: GrantedActionsHost,
  grant: NcRunActionGrant,
): Promise<void> {
  if (host.actionRunner === null) throw new Error('no actuator is wired on this node')
  const rule = host.rules.get(grant.ruleId)
  if (rule === null) throw new Error(`rule ${grant.ruleId} no longer exists`)
  await host.actionRunner.runGranted({
    ruleId: rule.id,
    ruleName: rule.name,
    deviceId: grant.deviceId,
    actionId: grant.runActionId,
  })
}
