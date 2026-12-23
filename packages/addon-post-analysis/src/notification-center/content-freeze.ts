/**
 * Freezing the content of a notification when it is made (planning#1502). An addon hands the hub a
 * tree and the data it binds (`NcOutboxPayload.content`); here the hub judges it, turns it into the
 * answer `content/<dlv>` serves and keeps it, once per delivery, for as long as the delivery opens.
 *
 * A notification with no content is the ordinary case and says nothing. Every way a content that
 * WAS handed in is not kept is a named log line (D391), and the push goes out with title and text.
 */
import { type IScopedLogger, validateNotificationContent } from '@dominevo/types'
import { buildContentSet, type ContentSetRow } from './content-set.js'
import type { NcOutboxEntry } from './outbox.js'

/** What the freeze asks of the store. */
export interface NcContentSetPort {
  ensureContent(row: ContentSetRow, bytes: Buffer): Promise<ContentSetRow>
}

export interface ContentFreezeDeps {
  readonly logger: IScopedLogger
  readonly contents?: NcContentSetPort
  readonly now: () => number
}

/** The content id, or null when none was frozen (the reason is logged, unless there was no content). */
export async function freezeNotificationContent(
  deps: ContentFreezeDeps,
  entry: NcOutboxEntry,
): Promise<string | null> {
  const draft = entry.payload.content
  if (draft === undefined) return null
  const skip = (reason: string, extra: Record<string, unknown> = {}): null => {
    deps.logger.warn('notification content refused: the push goes with title and text', {
      tags: { deviceId: entry.deviceId },
      meta: {
        reason,
        ruleId: entry.ruleId,
        targetId: entry.targetId,
        eventId: entry.recordId,
        ...extra,
      },
    })
    return null
  }
  if (deps.contents === undefined) return skip('no-store')
  const verdict = validateNotificationContent(draft)
  if (!verdict.ok) {
    return skip(verdict.reason, verdict.detail === undefined ? {} : { detail: verdict.detail })
  }
  const bytes = Buffer.from(verdict.json, 'utf8')
  const row = buildContentSet({
    deliveryId: entry.id,
    deviceId: entry.deviceId,
    bytes: bytes.byteLength,
    now: deps.now(),
  })
  try {
    return (await deps.contents.ensureContent(row, bytes)).id
  } catch (err) {
    return skip('write-failed', { error: String(err) })
  }
}
