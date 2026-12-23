/**
 * The person's notification inbox (planning#1426), end to end over the REAL outbox, records engine
 * and delivery index: what is written when, for whom, and what the capability answers.
 *
 * Disarm (each flips cases below): write on every status -> `dead / folded / replaced rows are not
 * listed`; key the row on the outbox id instead of the dedup reference -> `two devices, one row`;
 * reset `unread` on a merge -> `read survives`; skip the tombstone check -> `delete survives the
 * reconcile`; mark the first-run backfill unread -> `the first run is read`; read the person from the
 * input -> `another person's id is not found`.
 */
import {
  appTargetId,
  NOTIFIER_GROUP_KIND,
  type CapCaller,
  type GroupPost,
  type INotificationOwnHistoryProvider,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NcDeliveryIndex } from '../delivery-index.js'
import type { NcTargetRef } from '../dispatcher.js'
import { NcInboxCenter } from '../inbox/inbox-center.js'
import { isReallySent } from '../inbox/inbox-writer.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import {
  NcOutbox,
  type NcDeliverResult,
  type NcOutboxEnqueueInput,
  type NcOutboxEntry,
} from '../outbox.js'
import { outboxEntryToHistory } from '../rules-provider.js'
import { NcTextCatalog } from '../text-catalog.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_800_000_000_000
const KEY = 'inbox-test-key'
const ALICE = 'alice'
const BOB = 'bob'
const ALICE_PHONE = 7
const ALICE_WATCH = 8
const BOB_PHONE = 9
const GROUP = 'group-alice-bob'

function appTarget(deviceId: number, owner: string): NcTargetRef {
  return {
    id: appTargetId(deviceId),
    addonId: 'provider-personal-devices',
    name: `device ${deviceId}`,
    kind: 'dominevo-app',
    enabled: true,
    ownerUserId: owner,
  }
}
const TARGETS: readonly NcTargetRef[] = [
  appTarget(ALICE_PHONE, ALICE),
  appTarget(ALICE_WATCH, ALICE),
  appTarget(BOB_PHONE, BOB),
  {
    id: GROUP,
    addonId: 'core-notifier',
    name: 'Family',
    kind: NOTIFIER_GROUP_KIND,
    enabled: true,
    memberIds: [appTargetId(ALICE_PHONE), appTargetId(BOB_PHONE)],
  },
]

function rowInput(recordId: string, targetId: string, priority = 3): NcOutboxEnqueueInput {
  return {
    ruleId: 'rule-1',
    targetId,
    deviceId: 104,
    recordKind: 'object-event',
    recordId,
    trackId: recordId,
    payload: {
      ruleName: 'Garden',
      delivery: 'immediate',
      priority,
      media: 'best',
      subject: {
        deviceId: 104,
        trackId: recordId,
        eventId: recordId,
        className: 'person',
        zones: [],
        timestamp: 1_000,
      },
    },
  }
}

function person(userId: string): CapCaller {
  return { userId, isAdmin: false }
}

async function world(options?: {
  withHook?: boolean
  posts?: () => Promise<readonly GroupPost[]>
}) {
  const records = makeNcRecords()
  const clock = { now: T0 }
  const outcomes = new Map<string, NcDeliverResult>()
  const texts = new NcTextCatalog()
  const index = new NcDeliveryIndex(() => clock.now)
  let center: NcInboxCenter | null = null
  const outbox = new NcOutbox({
    records: records.records,
    logger: makeSilentLogger(),
    deliver: async (entry) =>
      outcomes.get(entry.recordId) ?? {
        ok: true,
        renderedTitle: `Title ${entry.recordId}`,
        renderedBody: `Body ${entry.recordId}`,
      },
    onSent: (entry) =>
      options?.withHook === false
        ? Promise.resolve()
        : (center?.onSent(entry) ?? Promise.resolve()),
    now: () => clock.now,
    backoffBaseMs: 1_000,
    backoffCapMs: 1_000,
  })
  center = new NcInboxCenter({
    records: records.records,
    logger: makeSilentLogger(),
    now: () => clock.now,
    listTargets: async () => TARGETS,
    toHistory: (entry) => outboxEntryToHistory(texts, entry),
    queryHistory: (q) => outbox.queryHistory(q),
    deliveryIndex: index,
    ...(options?.posts !== undefined ? { readGroupPosts: options.posts } : {}),
  })
  const provider: INotificationOwnHistoryProvider = center.provider(async () => KEY)
  const deliver = async (recordId: string, targetId: string, at: number, priority = 3) => {
    clock.now = at
    await outbox.enqueue([rowInput(recordId, targetId, priority)])
    await outbox.drainOnce()
  }
  const list = async (who: string, input: Record<string, unknown> = {}) => {
    const result = await provider.getOwnHistory({ limit: 50, caller: person(who), ...input })
    if (result.unchanged) throw new Error('expected entries')
    return result
  }
  return { records, outbox, center, provider, deliver, list, clock, index, outcomes }
}

describe('inbox write: who and when', () => {
  it('two devices of one person are ONE row', async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    // The same notification fanned to a second device: the same rule and dedup reference.
    await w.outbox.enqueue([rowInput('ev1', appTargetId(ALICE_WATCH))])
    await w.outbox.drainOnce()
    const mine = await w.list(ALICE)
    expect(mine.entries).toHaveLength(1)
    expect(mine.entries[0]?.title).toBe('Title ev1')
    expect((await w.list(BOB)).entries).toHaveLength(0)
  })

  it('a group delivery reaches every owner of a member; a row reaching a person both ways keeps the group', async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    await w.outbox.enqueue([rowInput('ev1', GROUP)])
    await w.outbox.drainOnce()
    const alice = await w.list(ALICE)
    expect(alice.entries).toHaveLength(1)
    expect(alice.entries[0]?.group).toEqual({ id: GROUP, name: 'Family' })
    const bob = await w.list(BOB)
    expect(bob.entries).toHaveLength(1)
    expect(bob.entries[0]?.group?.id).toBe(GROUP)
  })

  it('a dead row is never listed', async () => {
    const w = await world()
    w.outcomes.set('bad', { ok: false, error: 'nope', permanent: true })
    await w.deliver('bad', appTargetId(ALICE_PHONE), T0 + 1)
    expect((await w.list(ALICE)).entries).toHaveLength(0)
  })

  it('folded, replaced and unrendered rows are not "really sent"', () => {
    const base: NcOutboxEntry = {
      id: 'rule-1:a:t',
      ruleId: 'rule-1',
      targetId: 't',
      deviceId: 1,
      recordKind: 'object-event',
      recordId: 'a',
      status: 'sent',
      attempts: 1,
      nextAttemptAt: 0,
      createdAt: 1,
      updatedAt: 1,
      payload: {
        ruleName: 'R',
        delivery: 'immediate',
        priority: 3,
        media: 'best',
        renderedBody: 'b',
        subject: { deviceId: 1, className: 'person', zones: [], timestamp: 1 },
      },
    }
    expect(isReallySent(base)).toBe(true)
    expect(isReallySent({ ...base, status: 'pending' })).toBe(false)
    expect(isReallySent({ ...base, status: 'dead' })).toBe(false)
    expect(isReallySent({ ...base, payload: { ...base.payload, groupedInto: 'x' } })).toBe(false)
    expect(
      isReallySent({
        ...base,
        payload: {
          ...base.payload,
          replacedBy: { ruleId: 'r', ruleName: 'R', winnerRowId: 'w', at: 1 },
        },
      }),
    ).toBe(false)
    expect(isReallySent({ ...base, payload: { ...base.payload, renderedBody: undefined } })).toBe(
      false,
    )
  })

  it('a critical (priority 5) notification is flagged and filterable', async () => {
    const w = await world()
    await w.deliver('calm', appTargetId(ALICE_PHONE), T0 + 1, 3)
    await w.deliver('loud', appTargetId(ALICE_PHONE), T0 + 2, 5)
    const critical = await w.list(ALICE, { critical: true })
    expect(critical.entries.map((e) => e.title)).toEqual(['Title loud'])
    expect(critical.entries[0]?.critical).toBe(true)
  })
})

describe('inbox read state and delete', () => {
  it('read survives a second delivery; unread counts equal the list', async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    await w.deliver('ev2', appTargetId(ALICE_PHONE), T0 + 2)
    const first = (await w.list(ALICE)).entries[1]
    if (first === undefined) throw new Error('row')
    expect(
      await w.provider.markOwnRead({ ids: [first.id], read: true, caller: person(ALICE) }),
    ).toEqual({ updated: 1, notFound: [] })
    await w.outbox.enqueue([rowInput('ev1', appTargetId(ALICE_WATCH))])
    await w.outbox.drainOnce()
    const unread = await w.list(ALICE, { unread: true })
    const counted = await w.provider.getOwnUnread({ caller: person(ALICE) })
    expect(unread.entries.map((e) => e.title)).toEqual(['Title ev2'])
    expect(counted.total).toBe(unread.entries.length)
    expect(counted.groups).toEqual([{ groupId: GROUP, name: 'Family', unread: 0 }])
  })

  it("another person's id is not found, never forbidden, and changes nothing", async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    const mine = (await w.list(ALICE)).entries[0]
    if (mine === undefined) throw new Error('row')
    expect(
      await w.provider.markOwnRead({ ids: [mine.id], read: true, caller: person(BOB) }),
    ).toEqual({ updated: 0, notFound: [mine.id] })
    expect(await w.provider.deleteOwn({ ids: [mine.id], caller: person(BOB) })).toEqual({
      deleted: 0,
      notFound: [mine.id],
    })
    expect(await w.provider.getOwnEntry({ id: mine.id, caller: person(BOB) })).toEqual({
      entry: null,
    })
    expect((await w.list(ALICE)).entries[0]?.read).toBe(false)
  })

  it('a deleted row survives a reconcile and a backfill', async () => {
    const w = await world({ withHook: false })
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    await w.center.start()
    const row = (await w.list(ALICE)).entries[0]
    if (row === undefined) throw new Error('row')
    await w.provider.deleteOwn({ ids: [row.id], caller: person(ALICE) })
    await w.center.start()
    // A watermark that never landed is a backfill again.
    await w.records.records.kind(ncDurableRecordKinds.meta).delete('inbox-watermark')
    await w.center.start()
    expect((await w.list(ALICE)).entries).toHaveLength(0)
    w.center.stop()
  })
})

describe('inbox reconcile and backfill', () => {
  it('the first run backfills the kept rows as READ; a later reconcile writes a missed one unread', async () => {
    const w = await world({ withHook: false })
    await w.deliver('old', appTargetId(ALICE_PHONE), T0 + 1)
    await w.center.start()
    const first = await w.list(ALICE)
    expect(first.entries.map((e) => [e.title, e.read])).toEqual([['Title old', true]])
    await w.deliver('missed', appTargetId(ALICE_PHONE), T0 + 5)
    await w.center.start()
    const second = await w.list(ALICE)
    expect(second.entries.map((e) => [e.title, e.read])).toEqual([
      ['Title missed', false],
      ['Title old', true],
    ])
    // Idempotent: a third pass changes nothing.
    await w.center.start()
    expect((await w.list(ALICE)).entries).toHaveLength(2)
    w.center.stop()
  })
})

describe('inbox group posts', () => {
  const post: GroupPost = {
    id: 'p1',
    groupId: GROUP,
    groupName: 'Family',
    senderUserId: 'root',
    title: 'Dinner',
    body: 'Ready',
    priority: 3,
    createdAt: T0 + 10,
    members: [
      { targetId: appTargetId(ALICE_PHONE), status: 'sent' },
      { targetId: appTargetId(BOB_PHONE), status: 'failed' },
    ],
  }

  it('a post reaches the owners of the members that took it, once', async () => {
    const w = await world({ posts: async () => [post] })
    await w.list(ALICE)
    await w.list(ALICE)
    const alice = await w.list(ALICE)
    expect(alice.entries.map((e) => [e.title, e.group?.id])).toEqual([['Dinner', GROUP]])
    expect((await w.list(BOB)).entries).toHaveLength(0)
  })

  it('a failed pull serves the inbox without the posts and does not throw', async () => {
    const w = await world({
      posts: async () => {
        throw new Error('group cap down')
      },
    })
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    expect((await w.list(ALICE)).entries.map((e) => e.title)).toEqual(['Title ev1'])
  })
})

describe('inbox reads fail loudly', () => {
  it('a store that cannot be read THROWS: the count is an error, never 0', async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    const broken = new NcInboxCenter({
      records: {
        ...w.records.records,
        kind: () => {
          throw new Error('store down')
        },
      },
      logger: makeSilentLogger(),
      now: () => T0,
      listTargets: async () => TARGETS,
      toHistory: (entry) => outboxEntryToHistory(new NcTextCatalog(), entry),
      queryHistory: async () => [],
    })
    const provider = broken.provider(async () => KEY)
    await expect(provider.getOwnUnread({ caller: person(ALICE) })).rejects.toThrow('store down')
    await expect(provider.getOwnHistory({ limit: 5, caller: person(ALICE) })).rejects.toThrow(
      'store down',
    )
  })
})
