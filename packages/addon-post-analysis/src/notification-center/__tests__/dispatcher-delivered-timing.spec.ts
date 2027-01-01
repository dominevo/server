/**
 * The delivered line says WHERE a late notification spent its time (planning#1809).
 *
 * A push that left 30 s after its event had one number on its line, `eventToSentMs`. The logs of
 * that minute could not say whether the time went before the row was written (detection and
 * evaluation), between the row and the start of its send (the drain and its reads) or inside the
 * send. Three spans now add up to that number.
 */

import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import { NcDispatcher, type NcTargetRef } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'

const T0 = 1_787_331_449_282
const QUEUED_AFTER_MS = 1_500
const SEND_STARTED_AFTER_MS = 4_000
const SEND_TOOK_MS = 700

interface LoggedLine {
  readonly message: string
  readonly meta: Record<string, unknown>
}

interface LogExtras {
  readonly meta?: Record<string, unknown>
}

const TARGETS: readonly NcTargetRef[] = [
  { id: 'tgt-1', addonId: 'notifiers', name: 'A phone', kind: 'zentik', enabled: true },
]

function makeEntry(): NcOutboxEntry {
  return {
    id: 'rule-1:trk-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 101,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: T0 + QUEUED_AFTER_MS,
    updatedAt: T0 + QUEUED_AFTER_MS,
    payload: {
      ruleName: 'Person at the door',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      mediaFrame: 'full',
      subject: {
        deviceId: 101,
        trackId: 'trk-1',
        eventId: 'ev-1',
        className: 'person',
        zones: [],
        timestamp: T0,
      },
    },
  }
}

describe('NcDispatcher — the delivered line splits the time from event to send', () => {
  it('names the time before the row, before the send and inside the send', async () => {
    const lines: LoggedLine[] = []
    const record = (message: string, extras?: LogExtras): void => {
      lines.push({ message, meta: extras?.meta ?? {} })
    }
    const logger: IScopedLogger = {
      debug: record,
      info: record,
      warn: record,
      error: record,
      child: () => logger,
      withTags: () => logger,
    }
    let now = T0 + SEND_STARTED_AFTER_MS
    const dispatcher = new NcDispatcher({
      logger,
      listTargets: async () => TARGETS,
      send: async () => {
        now += SEND_TOOK_MS
        return { success: true }
      },
      getMediaForOwner: async (ownerKind) =>
        ownerKind === 'track'
          ? [
              makeTestMediaFile({
                kind: 'firstFrame',
                base64: Buffer.from('frame').toString('base64'),
                sizeBytes: 5,
                timestamp: T0,
              }),
            ]
          : [],
      getDeviceName: async () => 'A camera',
      now: () => now,
      sleep: async () => undefined,
    })
    await dispatcher.deliver(makeEntry())
    const delivered = lines.find((line) => line.message === 'notification delivered')
    expect(delivered?.meta).toMatchObject({
      eventToSentMs: SEND_STARTED_AFTER_MS + SEND_TOOK_MS,
      eventToQueuedMs: QUEUED_AFTER_MS,
      queuedToSendMs: SEND_STARTED_AFTER_MS - QUEUED_AFTER_MS,
      sendMs: SEND_TOOK_MS,
      attempt: 1,
    })
  })
})
