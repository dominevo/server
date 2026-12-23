/**
 * Freezing the content of a notification when it is made (planning#1502). The row holds a content
 * that was judged at the door it came in by (`judgeNotificationContent`); here it is only FROZEN:
 * written as the bytes `content/<dlv>` serves, once per delivery, for as long as the delivery
 * opens. Nothing is judged here, so a retry never judges again.
 *
 * A notification with no content is the ordinary case and says nothing. Every way a content the
 * row holds is not kept is a named log line (D391), and the push goes out with title and text.
 */
import type { IScopedLogger } from '@dominevo/types'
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
  const content = entry.payload.content
  if (content === undefined) return null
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
  const bytes = Buffer.from(JSON.stringify(content), 'utf8')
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
