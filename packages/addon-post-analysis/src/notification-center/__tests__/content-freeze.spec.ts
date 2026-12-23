/**
 * planning#1502: the content an addon hands in is judged and frozen when the notification is made.
 * A refusal is a named log line tagged with the device, and nothing is kept.
 *
 * Disarm: skip the validation -> the refused cases keep a content; drop the log -> they are silent.
 */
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

function entry(content?: unknown): NcOutboxEntry {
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
    const id = await freezeNotificationContent(deps, entry(DRAFT))
    expect(id).toBe(contentSetIdOf('rule-1:ev-1:tgt-1'))
    expect(kept).toHaveLength(1)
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

  it('a refused content keeps nothing and logs the reason, tagged with the device', async () => {
    const { deps, kept, logs } = setup()
    const button = {
      ...DRAFT,
      tree: { kind: 'button', action: 'calendar.next', child: DRAFT.tree },
    }
    expect(await freezeNotificationContent(deps, entry(button))).toBeNull()
    expect(await freezeNotificationContent(deps, entry('not a content'))).toBeNull()
    expect(kept).toEqual([])
    expect(refusals(logs)).toEqual([
      {
        tags: { deviceId: 0 },
        meta: expect.objectContaining({
          reason: 'interactive-node',
          ruleId: 'rule-1',
          targetId: 'tgt-1',
        }),
      },
      { tags: { deviceId: 0 }, meta: expect.objectContaining({ reason: 'bad-shape' }) },
    ])
  })

  it('a failed write and a node with no store are refusals too', async () => {
    const failing = setup(true)
    expect(await freezeNotificationContent(failing.deps, entry(DRAFT))).toBeNull()
    expect(refusals(failing.logs)).toEqual([
      expect.objectContaining({ meta: expect.objectContaining({ reason: 'write-failed' }) }),
    ])
    const { logs } = setup()
    expect(
      await freezeNotificationContent(
        { logger: makeRecordingLogger(logs), now: () => T0 },
        entry(DRAFT),
      ),
    ).toBeNull()
    expect(refusals(logs)).toEqual([
      expect.objectContaining({ meta: expect.objectContaining({ reason: 'no-store' }) }),
    ])
  })
})
