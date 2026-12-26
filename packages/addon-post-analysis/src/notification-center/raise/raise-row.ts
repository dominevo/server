/**
 * The outbox row of a notification an addon RAISED through `notification-send` (planning#1504).
 *
 * Such a row has no rule and no device behind it. Its words are the addon's own, frozen on the
 * row and sent verbatim: a `{{placeholder}}` in them is text, never a template. Its identity is
 * the pair (addon, occurrence key), so raising the same key again is a dedup hit.
 */
import type {
  CarriedBlocks,
  NotificationRaiseChoice,
  NotificationRaiseInput,
  OpenInput,
} from '@dominevo/types'
import type { NcOutboxEnqueueInput, NcOutboxEntry, NcOutboxPayload } from '../outbox.js'
import { NC_SYSTEM_DEVICE_ID } from '../rule-engine.js'

/** The record kind and the delivery of a raised row. */
export const ADDON_RAISE_KIND = 'addon-raise'
/** `lastError` of a raised row whose `notAfter` passed before it could leave. */
export const RAISE_TOO_LATE = 'too-late'
/** `lastError` of a raised row its own addon cancelled. */
export const RAISE_CANCELLED = 'cancelled-by-source'
/** `lastError` of a raised row whose addon was removed from the hub before it left. */
export const RAISE_SOURCE_UNAVAILABLE = 'source-unavailable'
/** A raise with no `notAfter` may leave until this long after its due time. */
export const RAISE_DEFAULT_LIFETIME_MS = 24 * 3_600_000
/** The class a raised row files under: it has no detection class. */
export const RAISE_CLASS_NAME = 'addon-raise'

const RULE_PREFIX = 'addon:'

/**
 * Why a raised row ended `sent` without a notification leaving (the inbox skips it).
 * `opted-out` is the per-rule opt-out of a target: no rule stands behind a raised row, so
 * nothing sets it on one today.
 */
export type NcRaiseSuppressed = 'snooze' | 'target-disabled' | 'opted-out'

/** The suppressed mark as a delivery result carries it: present only on a raised row. */
export interface NcRaiseSuppressedMark {
  readonly suppressed?: NcRaiseSuppressed
}

/** Whether a media file a raised row names is still in the hub store; `unknown` = the read failed. */
export type NcRaisedMediaState = 'present' | 'gone' | 'unknown'

/** What a raise freezes on its row; absent on every other row. */
export interface NcOutboxRaise {
  readonly addonId: string
  readonly occurrenceKey: string
  /** The words as the addon gave them, already in the hub's language. Sent verbatim. */
  readonly title: string
  readonly body: string
  readonly category?: NonNullable<NotificationRaiseInput['category']>
  readonly open?: NonNullable<NotificationRaiseInput['open']>
  /** Epoch ms: the row is not sent past this instant. */
  readonly notAfter: number
  /**
   * Epoch ms: the row was held until this instant when it was raised. Present only on a row
   * raised ahead of its time, which the ten-minute allowance windows do not count.
   */
  readonly notBefore?: number
  /**
   * Whether the hub's roster listed the addon when it raised. Only a row that froze `true` can
   * later be ended because its addon was removed; absent = the roster did not answer.
   */
  readonly sourceListed?: boolean
  /**
   * The buttons the addon offered, as it gave them. Only a person's own app is sent them; a tap
   * is judged against this list.
   */
  readonly choices?: readonly NotificationRaiseChoice[]
  /**
   * What it is about, by the addon's own ids (planning#1589): judged by the addon at every send.
   * EMPTY when an addon that must state a subject stated none: such a raise reaches nobody.
   */
  readonly subjectIds?: readonly string[]
  /** Its blocks, for the targets that draw nothing (planning#1614): each says them its own way. */
  readonly blocks?: CarriedBlocks
}

/** What the open-target decision is asked for a raise: its web address, or its app screen. */
export function raisedOpenInput(open: NcOutboxRaise['open']): OpenInput {
  if (open === undefined) return { subject: { kind: 'none' } }
  if ('url' in open) return { authoredUrl: open.url, subject: { kind: 'none' } }
  return { subject: { kind: 'app-target', app: open.app, target: open.target } }
}

/** The `ruleId` column of every row one addon raised. */
export function raiseRuleId(addonId: string): string {
  return `${RULE_PREFIX}${encodeURIComponent(addonId)}`
}

/** The addon a raised row belongs to, from its `ruleId`; `null` for any other row. */
export function raiseAddonOf(ruleId: string): string | null {
  if (!ruleId.startsWith(RULE_PREFIX)) return null
  try {
    return decodeURIComponent(ruleId.slice(RULE_PREFIX.length))
  } catch {
    return null
  }
}

/** The dedup segment of an occurrence key: a row id joins its parts with `:`, so the key is encoded. */
export function raiseDedupRef(occurrenceKey: string): string {
  return encodeURIComponent(occurrenceKey)
}

export function isRaiseRow(entry: Pick<NcOutboxEntry, 'recordKind'>): boolean {
  return entry.recordKind === ADDON_RAISE_KIND
}

/** The raise a row carries, or `undefined` for a row of another kind. */
export function raiseOf(
  entry: Pick<NcOutboxEntry, 'recordKind' | 'payload'>,
): NcOutboxRaise | undefined {
  return isRaiseRow(entry) ? entry.payload.raise : undefined
}

export interface NcRaiseRowInput {
  readonly raise: NcOutboxRaise
  readonly targetId: string
  /** The addon's display name as the hub knows it: what history shows as the source. */
  readonly sourceName: string
  readonly priority: number
  readonly keepInFront?: NonNullable<NotificationRaiseInput['keepInFront']>
  readonly now: number
  /** Hold the row until this instant (`notBefore`). */
  readonly notBefore?: number
  readonly artifacts?: NcOutboxPayload['artifacts']
  /** The content the addon sent, as the judge answered it: frozen when the notification is made. */
  readonly content?: NcOutboxPayload['content']
  /** The closed lines of its blocks, when the body only says those over again. */
  readonly closed?: NcOutboxPayload['closed']
}

/** The enqueue input of one raised row: one per (addon, occurrence key, target). */
export function raiseRowInput(input: NcRaiseRowInput): NcOutboxEnqueueInput {
  const { raise, now } = input
  const holdMs = input.notBefore === undefined ? 0 : Math.max(0, input.notBefore - now)
  return {
    ruleId: raiseRuleId(raise.addonId),
    targetId: input.targetId,
    deviceId: NC_SYSTEM_DEVICE_ID,
    recordKind: ADDON_RAISE_KIND,
    recordId: raise.occurrenceKey,
    dedupRef: raiseDedupRef(raise.occurrenceKey),
    ...(holdMs > 0 ? { holdMs } : {}),
    payload: {
      ruleName: input.sourceName,
      delivery: ADDON_RAISE_KIND,
      priority: input.priority,
      ...(input.keepInFront !== undefined ? { keepInFront: input.keepInFront } : {}),
      media: 'none',
      raise,
      ...(input.artifacts !== undefined && input.artifacts.length > 0
        ? { artifacts: input.artifacts }
        : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.closed !== undefined ? { closed: input.closed } : {}),
      subject: {
        deviceId: NC_SYSTEM_DEVICE_ID,
        className: RAISE_CLASS_NAME,
        zones: [],
        timestamp: now,
      },
    },
  }
}
