/**
 * What the notification centre holds that refers to a device, and what its own
 * reaction to the device's deletion does to each — the read half of "what uses
 * device D" (planning#1078). It asks the SAME pure planner the deleted-device
 * prune runs (`planDevicePrune`), so the answer cannot drift from the action:
 *
 *  - a rule, timelapse or summary that names the device is `rewritten` (the id
 *    leaves the list, or — when it was the last one — the rule is switched off,
 *    never widened); when the rule is already off and its last id is kept, the
 *    prune writes nothing and the reference is `dropped` (left as it was);
 *  - the permanent per-camera mute is `deleted-with-device` (the unmute).
 *
 * The alarm panel's lists are reported as one `notification-rule` reference
 * (`alarm-panel`) when the snapshot carries them (the node that serves the panel);
 * on another node the snapshot has none and they are a documented gap.
 */
import type { DeviceReference } from '@dominevo/types'
import { type NcPruneNote, type NcPruneSnapshot, planDevicePrune } from './device-prune.js'

const NEVER_RECORDED = (): boolean => false

type RuleEffect = Extract<DeviceReference['effect'], 'rewritten' | 'dropped'>

function effectOf(notes: readonly NcPruneNote[]): RuleEffect {
  return notes.some((n) => n.outcome !== 'kept') ? 'rewritten' : 'dropped'
}

export function describeNcDeviceUse(
  snapshot: NcPruneSnapshot,
  deviceId: number,
  owner: string,
): readonly DeviceReference[] {
  const plan = planDevicePrune(snapshot, new Set([deviceId]), NEVER_RECORDED)
  const names = new Map<string, string>(
    [...snapshot.rules, ...snapshot.timelapse, ...snapshot.summary].map((r) => [r.id, r.name]),
  )
  const edits = [...plan.rules, ...plan.timelapse, ...plan.summary]
  const references: DeviceReference[] = edits.map((edit) => ({
    kind: 'notification-rule',
    owner,
    refId: edit.ruleId,
    label: names.get(edit.ruleId) ?? edit.ruleId,
    effect: effectOf(edit.notes),
  }))
  if (plan.alarm !== null) {
    references.push({
      kind: 'notification-rule',
      owner,
      refId: 'alarm-panel',
      label: 'Alarm panel lists',
      effect: 'rewritten',
    })
  }
  if (plan.unmute.includes(deviceId)) {
    references.push({
      kind: 'notification-mute',
      owner,
      refId: String(deviceId),
      label: 'Notifications muted for this device',
      effect: 'deleted-with-device',
    })
  }
  return references
}
