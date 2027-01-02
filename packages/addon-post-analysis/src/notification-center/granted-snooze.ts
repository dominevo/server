/**
 * The silence a button of a notification granted: whose it is, and which windows it opens.
 *
 * A window is about the devices the notification NAMES (D1352). A notification about one device
 * opens that device's window; a list or a summary opens one window per device it names, each its
 * own, so each can be ended alone. The device a message about several is merely filed under (the
 * system's) never gets a window: a message that names no device silences its rule instead.
 */
import type { IScopedLogger, NcSnooze } from '@dominevo/types'
import type { NcSnoozeGrant } from './action-token.js'
import { NcActionRefusedError } from './action-token.js'
import type { NcDispatcher, NcSnoozeOwnerRead } from './dispatcher.js'
import { NC_SYSTEM_DEVICE_ID } from './rule-engine.js'
import type { NcRuleStore } from './rule-store.js'
import { isSnoozeExempt, type ActionStepsOf } from './snooze-exempt.js'
import type { NcSnoozeStore } from './snooze-store.js'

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

const SNOOZE_DANGER_COPY = 'This notification is about a danger — nothing was silenced'

export interface GrantedSnoozeHost {
  readonly actionStepsOf: ActionStepsOf
  readonly logger: IScopedLogger
  readonly snoozes: Pick<NcSnoozeStore, 'create'>
  readonly rules: Pick<NcRuleStore, 'get'>
  readonly dispatcher: Pick<NcDispatcher, 'snoozeOwnerOf'>
}

/** The devices a pressed silence is about: what the notification names, never where it is filed. */
export function silencedDevicesOfGrant(
  grant: Pick<NcSnoozeGrant, 'deviceId' | 'deviceIds'>,
): readonly number[] {
  const named =
    grant.deviceIds !== undefined && grant.deviceIds.length > 0 ? grant.deviceIds : [grant.deviceId]
  return [...new Set(named)].filter((deviceId) => deviceId !== NC_SYSTEM_DEVICE_ID)
}

/**
 * Open the windows a snooze button granted, and answer them: taking a press back is ending
 * exactly these (`cancelSnooze`), and nothing a person had silenced before.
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
  host: GrantedSnoozeHost,
  grant: NcSnoozeGrant,
): Promise<readonly NcSnooze[]> {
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
  const common = { userId, durationMinutes: grant.minutes, global: false, summary: false }
  const classes =
    grant.classes !== undefined && grant.classes.length > 0 ? { classes: grant.classes } : {}
  // It names devices, all of them in danger: a press on the whole message silences none (D1352).
  if (grant.deviceIds !== undefined && grant.deviceIds.length === 0) {
    throw new NcActionRefusedError(SNOOZE_DANGER_COPY)
  }
  const devices = silencedDevicesOfGrant(grant)
  const opened: NcSnooze[] = []
  if (grant.payloadMatch !== undefined) {
    // A subject window (planning#907) is about ONE value of ONE rule's addon event:
    // an addon event has no camera, so the window is rule-scoped and carries the
    // payload filter instead of a device.
    opened.push(
      await host.snoozes.create({
        ...common,
        scope: 'rule',
        ruleId: grant.ruleId,
        payloadMatch: grant.payloadMatch,
      }),
    )
  } else if (devices.length === 0) {
    // The notification names no device: what the person pointed at is this rule's messages.
    opened.push(
      await host.snoozes.create({ ...common, ...classes, scope: 'rule', ruleId: grant.ruleId }),
    )
  } else {
    // A device window per device named, because that is what the person pointed at — the
    // rule is provenance (D133). A person silencing the cat on 102 does not
    // know which of their rules produced this notification.
    for (const deviceId of devices) {
      opened.push(await host.snoozes.create({ ...common, ...classes, scope: 'device', deviceId }))
    }
  }
  for (const snooze of opened) {
    host.logger.info('snooze opened from a notification button', {
      tags: { deviceId: snooze.deviceId ?? grant.deviceId },
      meta: {
        snoozeId: snooze.id,
        scope: snooze.scope,
        by: userId,
        minutes: grant.minutes,
        classes: grant.classes ?? null,
        payloadMatch: grant.payloadMatch ?? null,
        ruleId: grant.ruleId,
      },
    })
  }
  return opened
}
