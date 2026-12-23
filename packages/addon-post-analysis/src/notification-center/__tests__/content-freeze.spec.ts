/**
 * planning#1502: the content a row holds was judged at the door; when the notification is made it
 * is only frozen, byte for byte. A content that could not be kept is a named log line tagged with
 * the device.
 *
 * Disarm: drop the log -> the failed write and the missing store are silent; drop the byte bound ->
 * a row read back over the limit is frozen and served.
 */
import {
  type JudgedNotificationContent,
  judgeNotificationContent,
  NOTIFICATION_CONTENT_MAX_BYTES,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { freezeNotificationContent } from '../content-freeze.js'
import { type ContentSetRow, contentSetIdOf } from '../content-set.js'
import type { NcOutboxEntry } from '../outbox.js'

const T0 = 1_792_593_648_000
const DRAFT = {
  tree: { kind: 'text', bind: 'event.title' },
  data: { records: { event: { title: { t: 'text', v: 'Water the plants' } } }, collections: {} },
}
/** What a row holds: the draft as the judge answered it at the door. */
function judged(): JudgedNotificationContent {
  const verdict = judgeNotificationContent(DRAFT)
  if (!verdict.ok) throw new Error(verdict.reason)
  return verdict.content
}

function entry(content?: JudgedNotificationContent): NcOutboxEntry {
  return {
    id: 'rule-1:ev-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 0,
    recordKind: 'system-event',
    recordId: 'ev-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: T0,
    updatedAt: T0,
    payload: {
      ruleName: 'Reminder',
      delivery: 'calendar-events',
      priority: 3,
      media: 'none',
      subject: { deviceId: 0, className: 'reminder', zones: [], timestamp: T0 },
      ...(content === undefined ? {} : { content }),
    },
  }
}

function setup(fail = false) {
  const logs: LogLine[] = []
  const kept: Array<{ row: ContentSetRow; json: string }> = []
  const deps = {
    logger: makeRecordingLogger(logs),
    contents: {
      ensureContent: async (row: ContentSetRow, bytes: Buffer): Promise<ContentSetRow> => {
        if (fail) throw new Error('disk full')
        kept.push({ row, json: bytes.toString('utf8') })
        return { ...row, ready: true }
      },
    },
    now: () => T0,
  }
  return { logs, kept, deps }
}

const refusals = (logs: readonly LogLine[]): unknown[] =>
  logs.filter((l) => l.message.startsWith('notification content refused')).map((l) => l.extras)

describe('freezing the content of a notification (planning#1502)', () => {
  it('keeps the answer the phone will read, under the id of the delivery', async () => {
    const { deps, kept, logs } = setup()
    const content = judged()
    const id = await freezeNotificationContent(deps, entry(content))
    expect(id).toBe(contentSetIdOf('rule-1:ev-1:tgt-1'))
    expect(kept).toHaveLength(1)
    // Exactly what the judge answered: nothing is judged or rewritten here.
    expect(kept[0]?.json).toBe(JSON.stringify(content))
    expect(JSON.parse(kept[0]?.json ?? '')).toEqual({ v: 1, minRenderer: 1, ...DRAFT })
    expect(kept[0]?.row).toMatchObject({
      deliveryId: 'rule-1:ev-1:tgt-1',
      deviceId: 0,
      ready: false,
    })
    expect(kept[0]?.row.bytes).toBe(Buffer.byteLength(kept[0]?.json ?? ''))
    expect(refusals(logs)).toEqual([])
  })

  it('a notification with no content keeps nothing and says nothing', async () => {
    const { deps, kept, logs } = setup()
    expect(await freezeNotificationContent(deps, entry())).toBeNull()
    expect(kept).toEqual([])
    expect(logs).toEqual([])
  })

  it('a failed write and a node with no store keep nothing and log the reason, tagged with the device', async () => {
    const failing = setup(true)
    expect(await freezeNotificationContent(failing.deps, entry(judged()))).toBeNull()
    expect(failing.kept).toEqual([])
    expect(refusals(failing.logs)).toEqual([
      {
        tags: { deviceId: 0 },
        meta: expect.objectContaining({
          reason: 'write-failed',
          ruleId: 'rule-1',
          targetId: 'tgt-1',
        }),
      },
    ])
    const { logs } = setup()
    expect(
      await freezeNotificationContent(
        { logger: makeRecordingLogger(logs), now: () => T0 },
        entry(judged()),
      ),
    ).toBeNull()
    expect(refusals(logs)).toEqual([
      expect.objectContaining({ meta: expect.objectContaining({ reason: 'no-store' }) }),
    ])
  })

  it('a row read back from the store over the byte limit is not frozen: the bound is checked again where the row is read', async () => {
    const { deps, kept, logs } = setup()
    const notes = { t: 'text', v: 'n'.repeat(NOTIFICATION_CONTENT_MAX_BYTES) }
    const stored = {
      ...entry(),
      payload: {
        ...entry().payload,
        content: { ...judged(), data: { records: { event: { notes } }, collections: {} } },
      },
    }
    // The run-time boundary: what the outbox reads back is text, and no compiler saw it.
    const reread: NcOutboxEntry = JSON.parse(JSON.stringify(stored))
    expect(await freezeNotificationContent(deps, reread)).toBeNull()
    expect(kept).toEqual([])
    expect(refusals(logs)).toEqual([
      {
        tags: { deviceId: 0 },
        meta: expect.objectContaining({
          reason: 'too-large',
          limit: NOTIFICATION_CONTENT_MAX_BYTES,
          ruleId: 'rule-1',
          targetId: 'tgt-1',
        }),
      },
    ])
    const [line] = refusals(logs)
    expect(line).toMatchObject({ meta: { bytes: expect.any(Number) } })
  })
})
