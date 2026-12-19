/**
 * The watch live-image sessions as consumers of a camera (`jpeg-watch`).
 *
 * Attributed where the session is OPENED: the session already holds who asked
 * (`client`, `owner`) and what it is producing (slot, width, fps), so the row
 * says them instead of leaving the camera held by a JPEG child nobody names.
 */
import type { DeviceConsumer } from '@dominevo/types'
import type { WatchSession } from './watch-live-sessions.js'

export function watchSessionConsumers(
  sessions: readonly WatchSession[],
): readonly DeviceConsumer[] {
  return sessions.map((s) => ({
    id: `watch#${s.sid}`,
    brokerId: 'watch',
    brokerRole: 'session',
    channel: 'watch',
    attribution: {
      kind: 'jpeg-watch',
      label: s.client,
      userId: s.owner,
      sessionId: s.sid,
      media: 'video',
      transport: 'transcode',
      extra: { slot: s.slot, width: String(s.width), fps: String(s.fps) },
    },
    since: s.openedAt,
  }))
}
