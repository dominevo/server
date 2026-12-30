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
  type NcHistoryAttachment,
  appTargetId,
  NOTIFIER_GROUP_KIND,
  type CapCaller,
  type IScopedLogger,
  type LogExtras,
  type GroupPost,
  type INotificationOwnHistoryProvider,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DELIVERY_INDEX_TTL_MS, NcDeliveryIndex } from '../delivery-index.js'
import type { NcTargetRef, NcUnreadableHolder } from '../dispatcher.js'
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

interface LoggedLine {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly extras: LogExtras | undefined
}
function makeRecordingLogger(): { logger: IScopedLogger; lines: LoggedLine[] } {
  const lines: LoggedLine[] = []
  const at =
    (level: LoggedLine['level']) =>
    (message: string, extras?: LogExtras): void => {
      lines.push({ level, message, extras })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

interface WorldOptions {
  withHook?: boolean
  posts?: (query: {
    since?: number
    until?: number
    limit: number
  }) => Promise<readonly GroupPost[]>
  targets?: () => Promise<readonly NcTargetRef[]>
  unreadable?: () => readonly NcUnreadableHolder[]
  users?: () => Promise<readonly string[]>
  logger?: IScopedLogger
  pullMinIntervalMs?: number
  pullTimeoutMs?: number
  /** Register every delivery in the index as the dispatcher does (the `dlv_` reference and its media). */
  register?: (entry: NcOutboxEntry, index: NcDeliveryIndex) => void
}

async function world(options?: WorldOptions) {
  const records = makeNcRecords()
  const clock = { now: T0 }
  const outcomes = new Map<string, NcDeliverResult>()
  /** What the send answers, when a spec decides it call by call. */
  const answer: { current: (() => Promise<NcDeliverResult>) | null } = { current: null }
  const texts = new NcTextCatalog()
  const index = new NcDeliveryIndex(() => clock.now)
  let center: NcInboxCenter | null = null
  const outbox = new NcOutbox({
    records: records.records,
    logger: makeSilentLogger(),
    deliver: async (entry) => {
      options?.register?.(entry, index)
      if (answer.current !== null) return answer.current()
      return (
        outcomes.get(entry.recordId) ?? {
          ok: true,
          renderedTitle: `Title ${entry.recordId}`,
          renderedBody: `Body ${entry.recordId}`,
        }
      )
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
    logger: options?.logger ?? makeSilentLogger(),
    now: () => clock.now,
    idKey: async () => KEY,
    listTargets: options?.targets ?? (async () => TARGETS),
    ...(options?.unreadable !== undefined ? { unreadableHolders: options.unreadable } : {}),
    toHistory: (entry) => outboxEntryToHistory(texts, entry),
    queryHistory: (q) => outbox.queryHistory(q),
    deliveryIndex: index,
    ...(options?.posts !== undefined ? { readGroupPosts: options.posts } : {}),
    ...(options?.users !== undefined ? { listUserIds: options.users } : {}),
    ...(options?.pullMinIntervalMs !== undefined
      ? { pullMinIntervalMs: options.pullMinIntervalMs }
      : {}),
    ...(options?.pullTimeoutMs !== undefined ? { pullTimeoutMs: options.pullTimeoutMs } : {}),
  })
  const provider: INotificationOwnHistoryProvider = center.provider()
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
  return { records, outbox, center, provider, deliver, list, clock, index, outcomes, answer }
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

  it('a member left out for their own stop is not told of it; the others are (planning#1504)', async () => {
    const w = await world()
    const stoppedMembers = [{ targetId: appTargetId(ALICE_PHONE), userId: ALICE }]
    w.outcomes.set('ev1', { ok: true, renderedTitle: 'T', renderedBody: 'B', stoppedMembers })
    await w.deliver('ev1', GROUP, T0 + 1)
    expect((await w.list(ALICE)).entries).toEqual([])
    expect((await w.list(BOB)).entries).toHaveLength(1)
  })

  it('the members told while the others wait for the GIF are credited at once, the others when sent to', async () => {
    const w = await world()
    const record = {
      renderedTitle: 'T',
      renderedBody: 'B',
      attachments: [
        { kind: 'still' as const, artifactId: 'art_s' },
        { kind: 'gif' as const, artifactId: 'art_g' },
      ],
      artifactIds: ['art_s', 'art_g'],
    }
    const phone = appTargetId(ALICE_PHONE)
    const rest = [appTargetId(BOB_PHONE)]
    let release: (result: NcDeliverResult) => void = () => undefined
    const second = new Promise<NcDeliverResult>((resolve) => (release = resolve))
    let rounds = 0
    w.answer.current = () => {
      rounds += 1
      if (rounds > 1) return second
      return Promise.resolve({
        ok: false,
        continues: true,
        error: 'the others wait',
        permanent: false,
        retry: { members: rest, waited: rest, reached: true, clean: true },
        told: { members: [phone], record },
        late: second.then(() => ({ artifactIds: [], attachments: [], notMade: 'art_g' })),
      })
    }
    const delivering = w.deliver('ev1', GROUP, T0 + 1)
    await vi.waitFor(async () => expect((await w.list(ALICE)).entries).toHaveLength(1))
    expect((await w.list(ALICE)).entries[0]).toMatchObject({
      title: 'T',
      media: [
        { kind: 'still', ref: 'artifact:art_s' },
        { kind: 'gif', ref: 'artifact:art_g' },
      ],
    })
    expect((await w.list(BOB)).entries).toEqual([])

    release({ ok: true, renderedTitle: 'T', renderedBody: 'B' })
    await delivering
    expect((await w.list(BOB)).entries).toHaveLength(1)
    // The GIF could not be made: the entry stops naming it.
    await vi.waitFor(async () =>
      expect((await w.list(ALICE)).entries[0]?.media).toEqual([
        { kind: 'still', ref: 'artifact:art_s' },
      ]),
    )
  })

  it('a dead row is never listed', async () => {
    const w = await world()
    w.outcomes.set('bad', { ok: false, error: 'nope', permanent: true })
    await w.deliver('bad', appTargetId(ALICE_PHONE), T0 + 1)
    expect((await w.list(ALICE)).entries).toHaveLength(0)
  })

  it('pending, dead, folded and replaced rows are not "really sent"', () => {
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
    // Its person stopped the camera (planning#1504): nothing reached them.
    expect(isReallySent({ ...base, payload: { ...base.payload, stoppedByRecipient: true } })).toBe(
      false,
    )
    // Rendered words are NOT required: the row reads as the History always read it.
    expect(isReallySent({ ...base, payload: { ...base.payload, renderedBody: undefined } })).toBe(
      true,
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

describe('inbox: the first start is persisted, only what came before it arrives read', () => {
  const MIN = 60_000
  function post(id: string, createdAt: number): GroupPost {
    return {
      id,
      groupId: GROUP,
      groupName: 'Family',
      senderUserId: 'root',
      title: id,
      body: 'Hello',
      priority: 3,
      createdAt,
      members: [{ targetId: appTargetId(ALICE_PHONE), status: 'sent' as const }],
    }
  }

  it('a catalog that stays partial over two passes: the older row and post are read, the new ones unread', async () => {
    const all: GroupPost[] = [post('old-post', T0 - 5 * MIN)]
    let down = true
    const w = await world({
      withHook: false,
      posts: async (q) =>
        all
          .filter((p) => q.since === undefined || p.createdAt >= q.since)
          .toSorted((a, b) => b.createdAt - a.createdAt)
          .slice(0, q.limit),
      targets: async () => TARGETS,
      unreadable: () => (down ? [{ addonId: 'core-notifier', error: 'down' }] : []),
    })
    await w.deliver('old-row', appTargetId(ALICE_PHONE), T0 - 4 * MIN)
    w.clock.now = T0
    await w.center.start()
    await w.deliver('new-row', appTargetId(ALICE_PHONE), T0 + 2 * MIN)
    all.push(post('new-post', T0 + 3 * MIN))
    w.clock.now = T0 + 10 * MIN
    await w.center.start()
    down = false
    w.clock.now = T0 + 20 * MIN
    await w.center.start()
    const read = Object.fromEntries((await w.list(ALICE)).entries.map((e) => [e.title, e.read]))
    expect(read).toEqual({
      'Title old-row': true,
      'old-post': true,
      'Title new-row': false,
      'new-post': false,
    })
    w.center.stop()
  })

  it('a read that pulls the posts before the first reconcile finished leaves the old posts read', async () => {
    const w = await world({
      withHook: false,
      posts: async () => [post('old-post', T0 - 5 * MIN)],
    })
    w.clock.now = T0
    await w.center.start()
    w.clock.now = T0 + MIN
    const meta = w.records.records.kind(ncDurableRecordKinds.meta)
    await meta.delete('inbox-posts-watermark')
    await meta.delete('inbox-watermark')
    await w.records.records
      .kind(ncDurableRecordKinds.inbox)
      .deleteWhere({ where: { userId: ALICE } })
    const entries = (await w.list(ALICE)).entries
    expect(entries.map((e) => [e.title, e.read])).toEqual([['old-post', true]])
    w.center.stop()
  })
})

describe('inbox: the media come from the attachment record of the delivery', () => {
  const attached = (attachments: readonly NcHistoryAttachment[]): NcDeliverResult => ({
    ok: true,
    renderedTitle: 'Title',
    renderedBody: 'Body',
    attachments,
  })

  it('the files by kind, with the crop they are, also after the delivery index forgot the delivery', async () => {
    const w = await world({ withHook: false })
    w.outcomes.set(
      'ev1',
      attached([
        { kind: 'still', artifactId: 'art-still' },
        { kind: 'crop', cropOf: 'person', artifactId: 'art-crop' },
        { kind: 'clip', artifactId: 'art-clip' },
      ]),
    )
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    w.clock.now = T0 + 3 * 86_400_000
    await w.center.start()
    const [entry] = (await w.list(ALICE)).entries
    expect(entry?.media).toEqual([
      { kind: 'still', ref: 'artifact:art-still' },
      { kind: 'crop', cropOf: 'person', ref: 'artifact:art-crop' },
      { kind: 'clip', ref: 'artifact:art-clip' },
    ])
    w.center.stop()
  })

  it('a file the hub could not store is no media item, and the drop is ONE logged line per row with the camera', async () => {
    const recorded = makeRecordingLogger()
    const w = await world({ logger: recorded.logger })
    w.outcomes.set(
      'ev1',
      attached([{ kind: 'still', artifactId: 'art-still' }, { kind: 'gif' }, { kind: 'clip' }]),
    )
    await w.outbox.enqueue([rowInput('ev1', GROUP)])
    await w.outbox.drainOnce()
    expect((await w.list(ALICE)).entries[0]?.media).toEqual([
      { kind: 'still', ref: 'artifact:art-still' },
    ])
    expect((await w.list(BOB)).entries[0]?.media).toHaveLength(1)
    const dropped = recorded.lines.filter((l) => /not stored/.test(l.message))
    expect(dropped).toHaveLength(1)
    expect(dropped[0]?.extras?.tags).toEqual({ deviceId: 104 })
    expect(dropped[0]?.extras?.meta).toMatchObject({ count: 2, kinds: ['gif', 'clip'] })
  })

  it("a person the delivery was not registered for gets no reference to its files (another person's reference)", async () => {
    const w = await world({
      register: (entry, index) =>
        index.register({
          deliveryId: entry.id,
          ownerUserId: ALICE,
          cameraDeviceId: entry.deviceId,
          media: [{ kind: 'still', artifactId: 'art-still' }],
        }),
    })
    w.outcomes.set('ev1', attached([{ kind: 'still', artifactId: 'art-still' }]))
    await w.outbox.enqueue([rowInput('ev1', GROUP)])
    await w.outbox.drainOnce()
    expect((await w.list(ALICE)).entries[0]?.media).toEqual([
      { kind: 'still', ref: 'artifact:art-still' },
    ])
    expect((await w.list(BOB)).entries[0]?.media).toBeUndefined()
  })

  it('a row written after the life of the delivery lists the files for its owner and for a stranger alike: the index no longer answers for it', async () => {
    const w = await world({
      withHook: false,
      register: (entry, index) =>
        index.register({
          deliveryId: entry.id,
          ownerUserId: ALICE,
          cameraDeviceId: entry.deviceId,
          media: [{ kind: 'still', artifactId: 'art-still' }],
        }),
    })
    w.outcomes.set('ev1', attached([{ kind: 'still', artifactId: 'art-still' }]))
    await w.outbox.enqueue([rowInput('ev1', GROUP)])
    await w.outbox.drainOnce()
    w.clock.now += DELIVERY_INDEX_TTL_MS + 1
    await w.center.start()
    // The same answer a restart gives (the index then holds nothing): the hub store, not this
    // list, is what opens a file only for the readers named at the send.
    const listed = [{ kind: 'still', ref: 'artifact:art-still' }]
    expect((await w.list(ALICE)).entries[0]?.media).toEqual(listed)
    expect((await w.list(BOB)).entries[0]?.media).toEqual(listed)
    w.center.stop()
  })
})

describe('inbox: a late live write is credited by the next reconcile', () => {
  it('a row fired 11 minutes before the watermark whose live write failed is credited', async () => {
    let down = false
    const w = await world({
      targets: async () => {
        if (down) throw new Error('catalog down')
        return TARGETS
      },
    })
    w.clock.now = T0
    await w.center.start()
    // The pass at T0 + 20 min sets the watermark there.
    w.clock.now = T0 + 20 * 60_000
    await w.center.start()
    down = true
    await w.deliver('late', appTargetId(ALICE_PHONE), T0 + 9 * 60_000)
    down = false
    expect((await w.list(ALICE)).entries).toHaveLength(0)
    w.clock.now = T0 + 25 * 60_000
    await w.center.start()
    expect((await w.list(ALICE)).entries.map((e) => e.title)).toEqual(['Title late'])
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

  it("a post's reference opens the person's own row, for the row's whole life, and nobody else's", async () => {
    const REF_ALICE = 'dlv_aaaaaaaaaaaaaaaaaaaaaa'
    const REF_BOB = 'dlv_bbbbbbbbbbbbbbbbbbbbbb'
    const reffed: GroupPost = {
      ...post,
      members: [
        { targetId: appTargetId(ALICE_PHONE), status: 'sent', ref: REF_ALICE },
        { targetId: appTargetId(BOB_PHONE), status: 'sent', ref: REF_BOB },
      ],
    }
    const w = await world({ posts: async () => [reffed] })
    const row = (await w.list(ALICE)).entries[0]
    if (row === undefined) throw new Error('row')
    // Well past the delivery index's day: only the row's own reference answers.
    w.clock.now += 3 * 86_400_000
    expect(await w.provider.getOwnEntry({ ref: REF_ALICE, caller: person(ALICE) })).toMatchObject({
      entry: { id: row.id, title: 'Dinner' },
    })
    expect(await w.provider.getOwnEntry({ ref: REF_BOB, caller: person(ALICE) })).toEqual({
      entry: null,
    })
    expect(await w.provider.getOwnEntry({ ref: REF_ALICE, caller: person(BOB) })).toEqual({
      entry: null,
    })
    expect(await w.provider.getOwnEntry({ ref: REF_BOB, caller: person(BOB) })).toMatchObject({
      entry: { title: 'Dinner' },
    })
  })

  it('a member that may have received the push is credited: pending or failed WITH a reference', async () => {
    const REF_ALICE = 'dlv_aaaaaaaaaaaaaaaaaaaaaa'
    const REF_BOB = 'dlv_bbbbbbbbbbbbbbbbbbbbbb'
    const maybe: GroupPost = {
      ...post,
      members: [
        { targetId: appTargetId(ALICE_PHONE), status: 'pending', ref: REF_ALICE },
        { targetId: appTargetId(BOB_PHONE), status: 'failed', detail: 'boom', ref: REF_BOB },
      ],
    }
    const w = await world({ posts: async () => [maybe] })
    expect((await w.list(ALICE)).entries.map((e) => e.title)).toEqual(['Dinner'])
    expect((await w.list(BOB)).entries.map((e) => e.title)).toEqual(['Dinner'])
    expect(await w.provider.getOwnEntry({ ref: REF_ALICE, caller: person(ALICE) })).toMatchObject({
      entry: { title: 'Dinner' },
    })
  })

  it('a member with NO reference (refused or skipped before the hand-off) gets no row', async () => {
    const refused: GroupPost = {
      ...post,
      members: [
        { targetId: appTargetId(BOB_PHONE), status: 'failed', detail: 'refused' },
        { targetId: appTargetId(ALICE_PHONE), status: 'skipped', detail: 'disabled' },
      ],
    }
    const w = await world({ posts: async () => [refused] })
    expect((await w.list(BOB)).entries).toHaveLength(0)
    expect((await w.list(ALICE)).entries).toHaveLength(0)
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
      idKey: async () => KEY,
      listTargets: async () => TARGETS,
      toHistory: (entry) => outboxEntryToHistory(new NcTextCatalog(), entry),
      queryHistory: async () => [],
    })
    const provider = broken.provider()
    await expect(provider.getOwnUnread({ caller: person(ALICE) })).rejects.toThrow('store down')
    await expect(provider.getOwnHistory({ limit: 5, caller: person(ALICE) })).rejects.toThrow(
      'store down',
    )
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('inbox: a partial target catalog loses nothing (D49)', () => {
  it('a holder that could not be read keeps the watermark, so the row lands once it answers', async () => {
    let holderDown = true
    const w = await world({
      withHook: false,
      targets: async () =>
        holderDown ? TARGETS.filter((t) => t.id !== appTargetId(ALICE_PHONE)) : TARGETS,
      unreadable: () =>
        holderDown ? [{ addonId: 'provider-personal-devices', error: 'down' }] : [],
    })
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    // The pass runs an hour later, so a watermark that DID advance would skip the row afterwards.
    w.clock.now = T0 + 3600_000
    await w.center.start()
    expect((await w.list(ALICE)).entries).toHaveLength(0)
    const meta = w.records.records.kind(ncDurableRecordKinds.meta)
    expect(await meta.get('inbox-watermark')).toBeNull()
    holderDown = false
    w.clock.now = T0 + 2 * 3600_000
    await w.center.start()
    expect((await w.list(ALICE)).entries.map((e) => e.title)).toEqual(['Title ev1'])
    expect(await meta.get('inbox-watermark')).not.toBeNull()
    w.center.stop()
  })

  it('an empty catalog next to rows to credit counts as partial', async () => {
    let empty = true
    const w = await world({ withHook: false, targets: async () => (empty ? [] : TARGETS) })
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    w.clock.now = T0 + 3600_000
    await w.center.start()
    const meta = w.records.records.kind(ncDurableRecordKinds.meta)
    expect(await meta.get('inbox-watermark')).toBeNull()
    empty = false
    await w.center.start()
    expect((await w.list(ALICE)).entries).toHaveLength(1)
    w.center.stop()
  })

  it('the catalog is read ONCE per reconcile, not once per row', async () => {
    let reads = 0
    const w = await world({
      withHook: false,
      targets: async () => {
        reads += 1
        return TARGETS
      },
    })
    for (let i = 0; i < 5; i += 1) await w.deliver(`ev${i}`, appTargetId(ALICE_PHONE), T0 + i + 1)
    reads = 0
    await w.center.start()
    expect(reads).toBe(1)
    w.center.stop()
  })

  it('a sent row that reached nobody is logged with its device: a warning when the catalog is partial, a debug line when whole', async () => {
    const recorded = makeRecordingLogger()
    let partial = true
    const w = await world({
      logger: recorded.logger,
      targets: async () => TARGETS,
      unreadable: () => (partial ? [{ addonId: 'core-notifier', error: 'down' }] : []),
    })
    await w.deliver('orphan-a', 'webhook-unowned', T0 + 1)
    partial = false
    await w.deliver('orphan-b', 'webhook-unowned', T0 + 2)
    const none = recorded.lines.filter((l) => l.message === 'inbox: a sent row reached no person')
    expect(none.map((l) => l.level)).toEqual(['warn', 'debug'])
    for (const line of none) expect(line.extras?.tags).toEqual({ deviceId: 104 })
  })
})

describe('inbox: the live write is retried, and the key is there before the backfill', () => {
  it('a live write that failed is written by the periodic reconcile, without a restart', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    let down = false
    const w = await world({
      targets: async () => {
        if (down) throw new Error('catalog down')
        return TARGETS
      },
    })
    await w.center.start()
    down = true
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    down = false
    expect((await w.list(ALICE)).entries).toHaveLength(0)
    w.clock.now = T0 + 11 * 60_000
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect((await w.list(ALICE)).entries.map((e) => e.title)).toEqual(['Title ev1'])
    w.center.stop()
  })

  it('start() backfills with no provider built yet: the key is a dependency, not a side effect of registering the capability', async () => {
    const w = await world({ withHook: false })
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    const fresh = new NcInboxCenter({
      records: w.records.records,
      logger: makeSilentLogger(),
      now: () => w.clock.now,
      idKey: async () => KEY,
      listTargets: async () => TARGETS,
      toHistory: (entry) => outboxEntryToHistory(new NcTextCatalog(), entry),
      queryHistory: (q) => w.outbox.queryHistory(q),
    })
    await fresh.start()
    fresh.stop()
    expect((await w.list(ALICE)).entries.map((e) => e.title)).toEqual(['Title ev1'])
  })
})

describe('inbox: the removed-person sweep needs two agreeing reads (D49)', () => {
  async function swept(reads: Array<() => Promise<readonly string[]>>) {
    let call = 0
    const w = await world({
      users: () => (reads[Math.min(call++, reads.length - 1)] ?? (async () => []))(),
    })
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    await w.deliver('ev2', appTargetId(BOB_PHONE), T0 + 2)
    await w.center.start()
    w.center.stop()
    return w
  }

  it('a person missing from one read but present in the other keeps the inbox', async () => {
    const w = await swept([async () => [ALICE], async () => [ALICE, BOB]])
    expect((await w.list(BOB)).entries).toHaveLength(1)
  })

  it('a person missing from both reads is removed', async () => {
    const w = await swept([async () => [ALICE], async () => [ALICE]])
    expect((await w.list(BOB)).entries).toHaveLength(0)
    expect((await w.list(ALICE)).entries).toHaveLength(1)
  })

  it('an empty or failed list removes nobody', async () => {
    for (const reads of [
      [async () => []],
      [async () => [ALICE], async () => []],
      [
        async (): Promise<readonly string[]> => {
          throw new Error('users down')
        },
      ],
    ]) {
      const w = await swept(reads)
      expect((await w.list(BOB)).entries).toHaveLength(1)
    }
  })
})

describe('inbox: group posts are pulled coalesced, bounded and complete', () => {
  function makePosts(count: number): GroupPost[] {
    return Array.from({ length: count }, (_, i) => ({
      id: `p${i}`,
      groupId: GROUP,
      groupName: 'Family',
      senderUserId: 'root',
      title: `Post ${i}`,
      body: 'Hello',
      priority: 3,
      createdAt: T0 + 1_000 + i,
      members: [{ targetId: appTargetId(ALICE_PHONE), status: 'sent' as const }],
    }))
  }
  /** The reader as the hub's history answers: newest first, `since` and `until` inclusive, `limit` rows. */
  function readerOver(all: readonly GroupPost[], calls: { n: number }) {
    return async (query: { since?: number; until?: number; limit: number }) => {
      calls.n += 1
      return all
        .filter(
          (p) =>
            (query.since === undefined || p.createdAt >= query.since) &&
            (query.until === undefined || p.createdAt <= query.until),
        )
        .toSorted((a, b) => b.createdAt - a.createdAt)
        .slice(0, query.limit)
    }
  }

  it('more than one page of posts is credited, every one of them', async () => {
    const calls = { n: 0 }
    const w = await world({ posts: readerOver(makePosts(450), calls) })
    const counted = await w.provider.getOwnUnread({ caller: person(ALICE) })
    expect(counted.total).toBe(450)
  })

  it('concurrent reads share one pull, and a read inside the interval pulls nothing', async () => {
    const calls = { n: 0 }
    const w = await world({ posts: readerOver(makePosts(3), calls), pullMinIntervalMs: 15_000 })
    await Promise.all([
      w.list(ALICE),
      w.list(ALICE),
      w.provider.getOwnUnread({ caller: person(ALICE) }),
    ])
    expect(calls.n).toBe(1)
    await w.list(ALICE)
    expect(calls.n).toBe(1)
    w.clock.now += 16_000
    await w.list(ALICE)
    expect(calls.n).toBe(2)
  })

  it('a pull that never answers does not hold the list: it answers after the timeout, logged', async () => {
    const recorded = makeRecordingLogger()
    const w = await world({
      logger: recorded.logger,
      posts: () => new Promise<readonly GroupPost[]>(() => {}),
      pullTimeoutMs: 20,
    })
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    expect((await w.list(ALICE)).entries.map((e) => e.title)).toEqual(['Title ev1'])
    expect(recorded.lines.some((l) => l.level === 'warn' && /slow/.test(l.message))).toBe(true)
  })

  it('a partial catalog credits what resolves but leaves the posts watermark where it was', async () => {
    const calls = { n: 0 }
    const w = await world({
      posts: readerOver(makePosts(2), calls),
      unreadable: () => [{ addonId: 'core-notifier', error: 'down' }],
    })
    await w.center.start()
    w.center.stop()
    const meta = w.records.records.kind(ncDurableRecordKinds.meta)
    expect(await meta.get('inbox-posts-watermark')).toBeNull()
  })
})

describe('inbox: words, search and references', () => {
  it('a sent row without rendered words reads as the History always read it', async () => {
    const w = await world()
    w.outcomes.set('plain', { ok: true })
    await w.deliver('plain', appTargetId(ALICE_PHONE), T0 + 1)
    const entries = (await w.list(ALICE)).entries
    expect(entries.map((e) => [e.title, e.body])).toEqual([['Garden', 'person']])
  })

  it('search ignores case and accents, in the title and the body', async () => {
    const w = await world()
    w.outcomes.set('a', { ok: true, renderedTitle: 'Café Dîner', renderedBody: 'Ça sent bon' })
    w.outcomes.set('b', { ok: true, renderedTitle: 'Garage', renderedBody: 'Door OPEN' })
    await w.deliver('a', appTargetId(ALICE_PHONE), T0 + 1)
    await w.deliver('b', appTargetId(ALICE_PHONE), T0 + 2)
    const titles = async (search: string) =>
      (await w.list(ALICE, { search })).entries.map((e) => e.title)
    expect(await titles('CAFE din')).toEqual(['Café Dîner'])
    expect(await titles('ca sent')).toEqual(['Café Dîner'])
    expect(await titles('door open')).toEqual(['Garage'])
    expect(await titles('nothing')).toEqual([])
  })

  it('a cursor of an older format lists from the top instead of failing', async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    const old = Buffer.from(JSON.stringify([T0, 'digest'])).toString('base64url')
    expect((await w.list(ALICE, { cursor: old })).entries).toHaveLength(1)
  })

  const registerStill =
    (owners: Record<string, string>) => (entry: NcOutboxEntry, index: NcDeliveryIndex) => {
      const owner = owners[entry.targetId]
      if (owner === undefined) return
      index.register({
        deliveryId: entry.id,
        ownerUserId: owner,
        cameraDeviceId: entry.deviceId,
        media: [{ kind: 'still', artifactId: `art-${entry.recordId}` }],
      })
    }

  it("an entry opens by its delivery reference for the row's whole life, not the index's 24 hours; only for its person", async () => {
    const w = await world({
      register: registerStill({
        [appTargetId(ALICE_PHONE)]: ALICE,
        [appTargetId(ALICE_WATCH)]: ALICE,
        [appTargetId(BOB_PHONE)]: BOB,
      }),
    })
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    await w.outbox.enqueue([rowInput('ev1', appTargetId(ALICE_WATCH))])
    await w.outbox.drainOnce()
    await w.deliver('ev2', appTargetId(BOB_PHONE), T0 + 3)
    const mine = (await w.list(ALICE)).entries
    expect(mine).toHaveLength(1)
    const phoneRef = w.index.refOf(`rule-1:ev1:${appTargetId(ALICE_PHONE)}`)
    const watchRef = w.index.refOf(`rule-1:ev1:${appTargetId(ALICE_WATCH)}`)
    if (phoneRef === undefined || watchRef === undefined) throw new Error('refs')
    const bobRef = w.index.refOf(`rule-1:ev2:${appTargetId(BOB_PHONE)}`)
    if (bobRef === undefined) throw new Error('bob ref')
    // Past the delivery index's life: the index forgot both deliveries.
    w.clock.now = T0 + 3 * 86_400_000
    expect(w.index.refOf(`rule-1:ev1:${appTargetId(ALICE_PHONE)}`)).toBeUndefined()
    const byPhone = await w.provider.getOwnEntry({ ref: phoneRef, caller: person(ALICE) })
    const byWatch = await w.provider.getOwnEntry({ ref: watchRef, caller: person(ALICE) })
    expect(byPhone.entry?.id).toBe(mine[0]?.id)
    expect(byWatch.entry?.id).toBe(mine[0]?.id)
    expect(byPhone.entry?.ref).toBeDefined()
    // Another person's reference is nothing, to anyone but its person.
    expect((await w.provider.getOwnEntry({ ref: phoneRef, caller: person(BOB) })).entry).toBeNull()
    expect((await w.provider.getOwnEntry({ ref: bobRef, caller: person(ALICE) })).entry).toBeNull()
    expect((await w.provider.getOwnEntry({ ref: bobRef, caller: person(BOB) })).entry?.title).toBe(
      'Title ev2',
    )
    // A delete takes the references with it.
    if (mine[0] === undefined) throw new Error('row')
    await w.provider.deleteOwn({ ids: [mine[0].id], caller: person(ALICE) })
    expect(
      (await w.provider.getOwnEntry({ ref: phoneRef, caller: person(ALICE) })).entry,
    ).toBeNull()
    expect(
      await w.records.records
        .kind(ncDurableRecordKinds['inbox-refs'])
        .count({ where: { userId: ALICE } }),
    ).toBe(0)
  })
})

describe('getOwnTrackTexts', () => {
  it('the first-start backfill writes the track pointers through the same write', async () => {
    const w = await world({ withHook: false })
    await w.deliver('old', appTargetId(ALICE_PHONE), T0 + 1)
    await w.center.start()
    const got = await w.provider.getOwnTrackTexts({
      deviceId: 104,
      trackIds: ['old'],
      caller: person(ALICE),
    })
    expect(got.items.map((i) => i.title)).toEqual(['Title old'])
    w.center.stop()
  })

  it("answers the caller's own newest text per track, with the row id the app opens", async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    await w.deliver('ev2', appTargetId(ALICE_PHONE), T0 + 5)
    const mine = await w.list(ALICE)
    const ev2 = mine.entries.find((e) => e.title === 'Title ev2')
    const got = await w.provider.getOwnTrackTexts({
      deviceId: 104,
      trackIds: ['ev1', 'ev2', 'ev-none'],
      caller: person(ALICE),
    })
    expect(got.items.map((i) => i.trackId).sort()).toEqual(['ev1', 'ev2'])
    expect(got.items.find((i) => i.trackId === 'ev2')).toEqual({
      trackId: 'ev2',
      title: 'Title ev2',
      body: 'Body ev2',
      createdAt: ev2?.at,
      id: ev2?.id,
    })
  })

  it("another person's track id is absent, and a delete removes the text", async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1)
    expect(
      (await w.provider.getOwnTrackTexts({ deviceId: 104, trackIds: ['ev1'], caller: person(BOB) }))
        .items,
    ).toEqual([])
    const row = (await w.list(ALICE)).entries[0]
    if (row === undefined) throw new Error('row')
    await w.provider.deleteOwn({ ids: [row.id], caller: person(ALICE) })
    expect(
      (
        await w.provider.getOwnTrackTexts({
          deviceId: 104,
          trackIds: ['ev1'],
          caller: person(ALICE),
        })
      ).items,
    ).toEqual([])
  })
})
