/**
 * The category of ONE notification: alarm, home, detections or system (planning#1042). `media` stays
 * in the type for declared addon kinds and stored rules, but nothing here returns it.
 *
 * It judges the EVENT, never the rule kind, and it is derived — nothing is stored. The
 * alarm verdict is the very derivation the snooze gate uses ({@link isSnoozeExempt}), so the
 * category and the exemption can never disagree about what an alarm is.
 *
 * The operator's reading of "system" is narrow: health and infrastructure only. A door, a
 * doorbell, a sensor or a low battery is something that happened to a device the person
 * sees, so it is `home` whenever it names a device.
 */
import {
  NC_ALARM_SYSTEM_EVENT_KINDS,
  type NcSystemEventKind,
  type NotificationCategory,
} from '@dominevo/types'
import type { NcOutboxEntry } from './outbox.js'
import { eventKindOf } from './content-metadata.js'
import { raiseOf } from './raise/raise-row.js'
import { isSnoozeExempt, type ActionStepsOf, type SnoozeExemptRule } from './snooze-exempt.js'

/** What the judgement reads besides the row: the rule, its Actions and the addon declarations. */
export interface NcCategoryContext {
  readonly ruleFor: (ruleId: string) => SnoozeExemptRule | null
  readonly actionStepsOf?: ActionStepsOf
  /** The category an addon event kind (`<addonId>/<kind>`) declares, if it declares one. */
  readonly addonEventCategory?: (qualifiedKind: string) => NotificationCategory | undefined
}

const ALARM_KINDS: ReadonlySet<string> = new Set(NC_ALARM_SYSTEM_EVENT_KINDS)

/** Facts about a device the person cares about: with a device they can see, these are home. */
const DEVICE_FACT_KINDS: ReadonlySet<NcSystemEventKind> = new Set([
  'device-battery-low',
  'device-battery-normal',
  'device-consumable-low',
  'device-consumable-normal',
  'device-command',
  'climate-window-open',
])

/** A finished export is a clip the person asked for: detections, the media face folded in. */
const MEDIA_SYSTEM_KINDS: ReadonlySet<NcSystemEventKind> = new Set(['export-completed'])

function systemCategory(entry: NcOutboxEntry, ctx: NcCategoryContext): NotificationCategory {
  const event = entry.payload.subject.systemEvent
  if (event === undefined) return 'system'
  if (event.kind === 'addon-event') {
    const declared =
      event.addonEventKind === undefined
        ? undefined
        : ctx.addonEventCategory?.(event.addonEventKind)
    return declared ?? 'system'
  }
  if (MEDIA_SYSTEM_KINDS.has(event.kind)) return 'detections'
  if (DEVICE_FACT_KINDS.has(event.kind) && event.deviceId !== undefined) return 'home'
  return 'system'
}

export function categoryOf(entry: NcOutboxEntry, ctx: NcCategoryContext): NotificationCategory {
  // A raised notification says what it is; it is never an alarm (an alarm bypasses snooze).
  const raise = raiseOf(entry)
  if (raise !== undefined) return raise.category ?? 'system'
  const event = entry.payload.subject.systemEvent
  if (event !== undefined && ALARM_KINDS.has(event.kind)) return 'alarm'
  const rule = ctx.ruleFor(entry.ruleId)
  if (rule !== null && isSnoozeExempt(rule, ctx.actionStepsOf)) return 'alarm'
  switch (eventKindOf(entry)) {
    case 'system-event':
      return systemCategory(entry, ctx)
    case 'device-event':
    case 'appliance':
    case 'calendar':
      return 'home'
    case 'timelapse':
    case 'summary':
    case 'detection':
    case 'audio':
    case 'occupancy':
    case 'package':
      return 'detections'
  }
}
