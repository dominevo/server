/**
 * planning#1502 at the dispatcher: a row that holds a content (`payload.content`, judged at the
 * door) has it frozen when the notification is made, the delivery index names it and the push names
 * `content/<dlv>`. A content that could not be kept is logged and the push goes out without the field.
 *
 * Disarm: drop the `content` field of the send -> the first case fails; name the path without a
 * frozen content -> the refused case carries it; freeze outside the app registration -> the
 * non-app case keeps a content nobody can open.
 */
import { judgeNotificationContent, type JudgedNotificationContent } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { NC_CONTENT_FREEZE_TIMEOUT_MS } from '../content-freeze.js'
import type { ContentSetRow } from '../content-set.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'
import { NcTextCatalog } from '../text-catalog.js'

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

const app: NcTargetRef = {
  id: 'tgt-1',
  addonId: 'personal',
  name: 'phone',
  kind: 'dominevo-app',
  enabled: true,
  ownerUserId: 'u-ann',
  liveGrant: true,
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
      template: { title: 'Reminder', body: 'Water the plants' },
      subject: { deviceId: 0, className: 'reminder', zones: [], timestamp: T0 },
      ...(content === undefined ? {} : { content }),
    },
  }
}

function harness(
  target: NcTargetRef = app,
  members: readonly NcTargetRef[] = [],
  over: {
    failWrite?: boolean
    noIndex?: boolean
    storeWait?: Promise<void>
    texts?: NcTextCatalog
  } = {},
) {
  const sends: NcSendInput[] = []
  const kept: Array<{ row: ContentSetRow; json: string }> = []
  const logs: LogLine[] = []
  const index = new NcDeliveryIndex(() => T0)
  const dispatcher = new NcDispatcher({
    logger: makeRecordingLogger(logs),
    listTargets: async () => [target, ...members],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Hub',
    ...(over.noIndex === true ? {} : { deliveryIndex: index }),
    contents: {
      ensureContent: async (row, bytes) => {
        if (over.failWrite === true) throw new Error('disk full')
        if (over.storeWait !== undefined) await over.storeWait
        kept.push({ row, json: bytes.toString('utf8') })
        return { ...row, ready: true }
      },
    },
    ...(over.texts === undefined ? {} : { texts: over.texts }),
    releaseCooldown: () => undefined,
    now: () => T0,
    sleep: async () => undefined,
  })
  return { dispatcher, sends, kept, logs, index }
}

describe('the content of a notification at send (planning#1502)', () => {
  it('freezes the content once, registers it on the delivery and names content/<dlv> in the push', async () => {
    const h = harness()
    const e = entry(judged())
    await h.dispatcher.deliver(e)
    expect(h.kept).toHaveLength(1)
    expect(JSON.parse(h.kept[0]?.json ?? '')).toEqual({ v: 1, minRenderer: 1, ...DRAFT })
    const ref = h.index.refOf(e.id)
    expect(ref).toBeDefined()
    expect(h.sends).toHaveLength(1)
    expect(h.sends[0]?.notification.content).toBe(`content/${ref}`)
    const found = h.index.lookup(ref ?? '', 'u-ann')
    expect(found.ok && found.record.contentId).toBe(h.kept[0]?.row.id)
  })

  it('a content that could not be kept is logged and the push goes out with title and text, without the field', async () => {
    const h = harness(app, [], { failWrite: true })
    const e = entry(judged())
    await h.dispatcher.deliver(e)
    expect(h.kept).toEqual([])
    expect(h.sends).toHaveLength(1)
    expect(h.sends[0]?.notification.content).toBeUndefined()
    expect(h.sends[0]?.notification.title).toBe('Reminder')
    const found = h.index.lookup(h.index.refOf(e.id) ?? '', 'u-ann')
    expect(found.ok && found.record.contentId).toBeUndefined()
    expect(
      h.logs.find((l) => l.message.startsWith('notification content refused'))?.extras,
    ).toMatchObject({ tags: { deviceId: 0 }, meta: { reason: 'write-failed' } })
  })

  it('a node with no delivery index sends without the field and says why: the content is not dropped in silence', async () => {
    const h = harness(app, [], { noIndex: true })
    await h.dispatcher.deliver(entry(judged()))
    expect(h.kept).toEqual([])
    expect(h.sends).toHaveLength(1)
    expect(h.sends[0]?.notification.content).toBeUndefined()
    expect(
      h.logs
        .filter((l) => l.message.startsWith('notification content refused'))
        .map((l) => l.extras),
    ).toEqual([
      { tags: { deviceId: 0 }, meta: expect.objectContaining({ reason: 'no-delivery-index' }) },
    ])
    // A row with no content says nothing there either.
    const plain = harness(app, [], { noIndex: true })
    await plain.dispatcher.deliver(entry())
    expect(plain.logs.some((l) => l.message.startsWith('notification content refused'))).toBe(false)
  })

  it('a row with no content sends as before: nothing kept, no field, no refusal line', async () => {
    const h = harness()
    await h.dispatcher.deliver(entry())
    expect(h.kept).toEqual([])
    expect(h.sends[0]?.notification.content).toBeUndefined()
    expect(h.logs.some((l) => l.message.startsWith('notification content refused'))).toBe(false)
  })

  it('a target that is not the app keeps no content and carries no path', async () => {
    const chat: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'chat',
      name: 'chat',
      kind: 'chat',
      enabled: true,
    }
    const h = harness(chat)
    await h.dispatcher.deliver(entry(judged()))
    expect(h.sends).toHaveLength(1)
    expect(h.kept).toEqual([])
    expect(h.sends[0]?.notification.content).toBeUndefined()
  })

  it('a group freezes one content for its app members and the push names it', async () => {
    const group: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'core-notifier',
      name: 'Family',
      kind: 'group',
      enabled: true,
      memberIds: ['m-a', 'm-b'],
    }
    const a: NcTargetRef = { ...app, id: 'm-a', ownerUserId: 'u-ann' }
    const b: NcTargetRef = { ...app, id: 'm-b', ownerUserId: 'u-bob' }
    const h = harness(group, [a, b])
    const e = entry(judged())
    await h.dispatcher.deliver(e)
    expect(h.kept).toHaveLength(1)
    const ref = h.index.refOf(e.id) ?? ''
    expect(h.sends[0]?.notification.content).toBe(`content/${ref}`)
    for (const user of ['u-ann', 'u-bob']) {
      const found = h.index.lookup(ref, user)
      expect(found.ok && found.record.contentId, user).toBe(h.kept[0]?.row.id)
    }
  })
})

describe('a slow store never holds the push (planning#1550)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Lets the send run up to the bound, and checks it had not gone out before. */
  async function sendAtTheBound(h: ReturnType<typeof harness>): Promise<void> {
    const sending = h.dispatcher.deliver(entry(judged()))
    await vi.advanceTimersByTimeAsync(NC_CONTENT_FREEZE_TIMEOUT_MS - 1)
    expect(h.sends).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(h.sends).toHaveLength(1)
    await sending
  }

  function expectSentWithout(h: ReturnType<typeof harness>): void {
    expect(h.sends).toHaveLength(1)
    expect(h.sends[0]?.notification.title).toBe('Reminder')
    expect(h.sends[0]?.notification.content).toBeUndefined()
    const found = h.index.lookup(h.index.refOf(entry().id) ?? '', 'u-ann')
    expect(found.ok && found.record.contentId).toBeUndefined()
    expect(
      h.logs
        .filter((l) => l.message.startsWith('notification content refused'))
        .map((l) => l.extras),
    ).toEqual([
      {
        tags: { deviceId: 0 },
        meta: expect.objectContaining({ reason: 'timeout', ruleId: 'rule-1' }),
      },
    ])
  }

  it('is a few seconds at most', () => {
    expect(NC_CONTENT_FREEZE_TIMEOUT_MS).toBeLessThanOrEqual(5_000)
  })

  it('a store that never answers: the push goes at the bound, without the content', async () => {
    vi.useFakeTimers()
    const h = harness(app, [], { storeWait: new Promise<void>(() => undefined) })
    await sendAtTheBound(h)
    expectSentWithout(h)
  })

  it('a group waits once for all its app members, not once each', async () => {
    vi.useFakeTimers()
    const members = ['m-1', 'm-2'].map((id) => ({ ...app, id }))
    const group: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'groups',
      name: 'group',
      kind: 'group',
      enabled: true,
      memberIds: ['m-1', 'm-2'],
    }
    const h = harness(group, members, { storeWait: new Promise<void>(() => undefined) })
    await sendAtTheBound(h)
  })

  it.each([
    ['finishes', (settle: { ok: () => void }) => settle.ok()],
    ['fails', (settle: { fail: () => void }) => settle.fail()],
  ] as const)('a store that %s late changes nothing that was sent', async (_name, late) => {
    vi.useFakeTimers()
    const unhandled: unknown[] = []
    const onUnhandled = (err: unknown): void => {
      unhandled.push(err)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      let ok = (): void => undefined
      let fail = (): void => undefined
      const storeWait = new Promise<void>((resolve, reject) => {
        ok = () => resolve()
        fail = () => reject(new Error('disk gone'))
      })
      const h = harness(app, [], { storeWait })
      await sendAtTheBound(h)
      late({ ok, fail })
      vi.useRealTimers()
      // A rejection nobody handles is reported after the microtasks: one real turn is enough.
      await new Promise<void>((resolve) => setTimeout(resolve, 5))
      expect(unhandled).toEqual([])
      expectSentWithout(h)
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})

describe('the closed text of a row that draws a list (planning#1607)', () => {
  const WHOLE = 'Main:\n• P → 1.1 — installed'
  const CLOSED = { total: 5, body: 'One\nTwo\nThree\nand 2 more' }
  /** A row of the centre's own list: no template, a catalog body that is the list alone. */
  const listed = (
    template?: { readonly title?: string; readonly body?: string },
    bodyKey = 'system.addon-updated.body',
  ): NcOutboxEntry => {
    const base = entry(judged())
    const { template: _own, ...payload } = base.payload
    return {
      ...base,
      payload: {
        ...payload,
        closed: CLOSED,
        ...(template === undefined ? {} : { template }),
        subject: {
          ...payload.subject,
          systemEvent: {
            kind: 'addon-updated',
            subject: 'x',
            titleKey: 'system.server-updated.title',
            bodyKey,
            textParams: { packageName: 'P', nodeName: 'N' },
            updates: [
              {
                nodeId: 'hub',
                nodeName: 'Main',
                part: 'addon',
                packageName: 'P',
                toVersion: '1.1',
                outcome: 'installed',
              },
            ],
            data: {},
          },
        },
      },
    }
  }

  it('rides beside the whole text, under the title with the total', async () => {
    const h = harness()
    const result = await h.dispatcher.deliver(listed())
    expect(h.sends[0]?.notification).toMatchObject({
      body: WHOLE,
      closed: { title: 'Server updated · 5', body: CLOSED.body },
    })
    // History keeps what was sent whole.
    expect(result).toMatchObject({
      renderedTitle: 'Server updated',
      renderedBody: WHOLE,
    })
  })

  it('takes the title an operator wrote', async () => {
    const h = harness()
    await h.dispatcher.deliver(listed({ title: 'New versions' }))
    expect(h.sends[0]?.notification.closed?.title).toBe('New versions · 5')
  })

  it.each([
    ['a body an operator wrote', listed({ body: 'Look at the updates' })],
  ])('is left out beside %s', async (_what, row) => {
    const h = harness()
    await h.dispatcher.deliver(row)
    expect(h.sends[0]?.notification).not.toHaveProperty('closed')
    // Words the drawing does not hold: both are shown.
    expect(h.sends[0]?.notification.content).toBeDefined()
  })

  it.each([
    ['a sentence of the catalog', listed(undefined, 'system.node-updating.body.plain')],
    ['the list among the words of an operator', listed({ body: 'New today:\n{{list}}' })],
  ])('and %s go out without the drawing: nothing is shown twice', async (_what, row) => {
    const h = harness()
    await h.dispatcher.deliver(row)
    expect(h.sends[0]?.notification.body).not.toBe('')
    expect(h.sends[0]?.notification).not.toHaveProperty('closed')
    expect(h.sends[0]?.notification).not.toHaveProperty('content')
    expect(h.logs.some((l) => l.message.includes('without its drawing'))).toBe(true)
  })

  it('a text its producer vouches for is closed as the drawing, until an operator edits it', async () => {
    const vouched = listed(undefined, 'alarm.arming.body.allDevices')
    const { subject } = vouched.payload
    if (subject.systemEvent === undefined) throw new Error('no system event')
    const { updates: _updates, ...system } = subject.systemEvent
    const row = {
      ...vouched,
      payload: {
        ...vouched.payload,
        bodyRepeatsContent: true as const,
        subject: { ...subject, systemEvent: system },
      },
    }
    const shipped = harness()
    await shipped.dispatcher.deliver(row)
    expect(shipped.sends[0]?.notification.closed?.body).toBe(CLOSED.body)
    const texts = new NcTextCatalog({
      language: 'en',
      overrides: { en: { 'alarm.arming.body.allDevices': 'Good night' } },
    })
    const edited = harness(app, [], { texts })
    await edited.dispatcher.deliver(row)
    expect(edited.sends[0]?.notification.body).toBe('Good night')
    expect(edited.sends[0]?.notification).not.toHaveProperty('closed')
  })

  it('reaches a group for its phones, and no destination that draws nothing', async () => {
    const group = harness(
      { ...app, id: 'tgt-1', kind: 'group', liveGrant: false, memberIds: ['m-1'] },
      [{ ...app, id: 'm-1' }],
    )
    await group.dispatcher.deliver(listed())
    expect(group.sends[0]?.notification.closed?.body).toBe(CLOSED.body)
    const other = harness({ ...app, kind: 'ntfy', liveGrant: false })
    await other.dispatcher.deliver(listed())
    expect(other.sends[0]?.notification).not.toHaveProperty('closed')
    expect(other.sends[0]?.notification.body).toBe(WHOLE)
  })
})
