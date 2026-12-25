/**
 * Freezing the content of a notification when it is made (planning#1502). The row's field takes
 * only what `judgeNotificationContent` answered (`JudgedNotificationContent`); here it is FROZEN:
 * written as the bytes `content/<dlv>` serves, once per delivery, for as long as the delivery
 * opens. The tree is not judged again, so a retry never judges twice.
 *
 * The row is read back from the outbox as text, which no compiler saw: the one bound that protects
 * the store and the phone, the byte size, is checked again here and a row over it is skipped.
 *
 * A notification with no content is the ordinary case and says nothing. Every way a content the
 * row holds is not kept is a named log line (D391), and the push goes out with title and text.
 */
import {
  type IScopedLogger,
  type JudgedNotificationContent,
  NOTIFICATION_CONTENT_MAX_BYTES,
} from '@dominevo/types'
import { buildContentSet, type ContentSetRow } from './content-set.js'
import type { NcOutboxEntry } from './outbox.js'
import { WithinMsTimeout, withinMs } from './within-ms.js'

/**
 * How long a send waits for its content to be kept: the row, the trim, the artifact root and the
 * bytes together. A push is never held by slow storage; past this it goes without the content. A
 * write that finishes later leaves a set no delivery names, which the hourly sweep drops at its end
 * of life.
 */
export const NC_CONTENT_FREEZE_TIMEOUT_MS = 3_000

/** What the freeze asks of the store. */
export interface NcContentSetPort {
  ensureContent(row: ContentSetRow, bytes: Buffer): Promise<ContentSetRow>
}

export interface ContentFreezeDeps {
  readonly logger: IScopedLogger
  readonly contents?: NcContentSetPort
  readonly now: () => number
}

/** One judged content to keep, and what its log line names. */
export interface ContentToFreeze {
  readonly deliveryId: string
  /** The device the notification is about; 0 for none. */
  readonly deviceId: number
  readonly content: JudgedNotificationContent
  readonly meta: Readonly<Record<string, unknown>>
}

/** The content id, or null when it was not kept (the reason is logged). */
export async function freezeContent(
  deps: ContentFreezeDeps,
  input: ContentToFreeze,
): Promise<string | null> {
  const { content, deliveryId, deviceId } = input
  const skip = (reason: string, extra: Record<string, unknown> = {}): null => {
    deps.logger.warn('notification content refused: the push goes with title and text', {
      tags: { deviceId },
      meta: { reason, ...input.meta, ...extra },
    })
    return null
  }
  if (deps.contents === undefined) return skip('no-store')
  const bytes = Buffer.from(JSON.stringify(content), 'utf8')
  if (bytes.byteLength > NOTIFICATION_CONTENT_MAX_BYTES) {
    return skip('too-large', { bytes: bytes.byteLength, limit: NOTIFICATION_CONTENT_MAX_BYTES })
  }
  const row = buildContentSet({
    deliveryId,
    deviceId,
    bytes: bytes.byteLength,
    now: deps.now(),
    ...(content.ask !== undefined ? { asks: true } : {}),
  })
  try {
    const kept = await withinMs(
      deps.contents.ensureContent(row, bytes),
      NC_CONTENT_FREEZE_TIMEOUT_MS,
      'content write',
    )
    return kept.id
  } catch (err) {
    return skip(err instanceof WithinMsTimeout ? 'timeout' : 'write-failed', {
      error: String(err),
    })
  }
}

/** The content id of an outbox row, or null when none was frozen (silent when it held none). */
export async function freezeNotificationContent(
  deps: ContentFreezeDeps,
  entry: NcOutboxEntry,
): Promise<string | null> {
  const content = entry.payload.content
  if (content === undefined) return null
  return freezeContent(deps, {
    deliveryId: entry.id,
    deviceId: entry.deviceId,
    content,
    meta: { ruleId: entry.ruleId, targetId: entry.targetId, eventId: entry.recordId },
  })
}
