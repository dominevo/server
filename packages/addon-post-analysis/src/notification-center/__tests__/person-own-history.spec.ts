/**
 * `notification-own-history.getOwnHistory` (planning#1344): the notifications a PERSON was sent -
 * their own targets, the notifier groups they are a member of, the buckets that reach them and the
 * audiences they belong to - read off the REAL outbox through the REAL `listOwnHistory` wiring.
 * The person is the caller's identity, never an input.
 *
 * Disarm (each flips cases below): drop the own-target set -> the "other person" rows come back;
 * drop the group-membership step -> `a member sees a group delivery` fails; list every group ->
 * `a non-member does not` fails; drop the bucket read -> the bucket row is missing; drop the audience
 * predicate -> the admins-only row is missing for the admin or leaks to the member; take the person
 * from the input instead of the caller -> `the caller's identity decides` fails; drop
 * `statuses: ['sent']` -> the dead row is listed; let the tombstone through `queryHistory` -> the
 * deleted row is listed; hand out the thumbnail without the index lookup -> `a delivery the index
 * does not hold has no thumbnail`.
 */
import {
  appTargetId,
  audienceTargetId,
  bucketTargetId,
  NOTIFIER_GROUP_KIND,
  type CapCaller,
  type NcHistoryEntry,
  type NcOwnHistoryResult,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  opaqueHistoryId,
  readPersonOwnHistory,
  type PersonOwnHistoryDeps,
} from '../person-own-history.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { NcOutbox, type NcDeliverResult, type NcOutboxEnqueueInput } from '../outbox.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { listOwnHistory, toStoreQuery } from '../own-history.js'
import { outboxEntryToHistory } from '../rules-provider.js'
import { NcTextCatalog } from '../text-catalog.js'
import type { NcTargetRef } from '../dispatcher.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = 1_800_000_000_000
const STILL_ID = `art_${'S'.repeat(22)}`
/** Alice's two personal devices, Bob's one. */
const ALICE_PHONE = 7
const ALICE_WATCH = 8
const BOB_PHONE = 9
const ALICE = 'alice'
const BOB = 'bob'
const CAROL = 'carol'
const GROUP_ALICE_BOB = 'group-alice-bob'
const GROUP_BOB_ONLY = 'group-bob-only'
const BUCKET_FAMILY = bucketTargetId('family')
const BUCKET_OTHERS = bucketTargetId('others')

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
function groupTarget(id: string, memberIds: readonly string[]): NcTargetRef {
  return {
    id,
    addonId: 'core-notifier',
    name: id,
    kind: NOTIFIER_GROUP_KIND,
    enabled: true,
    memberIds,
  }
}
const TARGETS: readonly NcTargetRef[] = [
  appTarget(ALICE_PHONE, ALICE),
  appTarget(ALICE_WATCH, ALICE),
  appTarget(BOB_PHONE, BOB),
  groupTarget(GROUP_ALICE_BOB, [appTargetId(ALICE_PHONE), appTargetId(BOB_PHONE)]),
  groupTarget(GROUP_BOB_ONLY, [appTargetId(BOB_PHONE)]),
]

function rowInput(recordId: string, targetId: string, extra?: { groupedInto: string }) {
  const input: NcOutboxEnqueueInput = {
    ruleId: 'rule-1',
    targetId,
    deviceId: 104,
    recordKind: 'object-event',
    recordId,
    trackId: recordId,
    payload: {
      ruleName: 'Garden',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      ...(extra !== undefined ? { groupedInto: extra.groupedInto } : {}),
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
  return input
}

interface Person {
  readonly userId: string
  readonly isAdmin: boolean
}
const PERSON_ALICE: Person = { userId: ALICE, isAdmin: false }
const PERSON_BOB: Person = { userId: BOB, isAdmin: false }
const PERSON_CAROL: Person = { userId: CAROL, isAdmin: false }
const PERSON_ADMIN: Person = { userId: 'root', isAdmin: true }

async function world() {
  const records = makeNcRecords()
  const clock = { now: T0 }
  const outcomes = new Map<string, NcDeliverResult>()
  const outbox = new NcOutbox({
    records: records.records,
    logger: makeSilentLogger(),
    deliver: async (entry) =>
      outcomes.get(entry.recordId) ?? {
        ok: true,
        renderedTitle: `Title ${entry.recordId}`,
        renderedBody: `Body ${entry.recordId}`,
      },
    now: () => clock.now,
    backoffBaseMs: 1_000,
    backoffCapMs: 1_000,
  })
  const index = new NcDeliveryIndex(() => clock.now)
  const texts = new NcTextCatalog()
  const listOwn = (
    own: () => Promise<readonly string[]>,
    query: Parameters<typeof listOwnHistory>[1],
  ) =>
    listOwnHistory(
      {
        ownTargetIds: own,
        readBatch: async (batch) => {
          const rows = await outbox.queryHistory(toStoreQuery(batch))
          const mapped: NcHistoryEntry[] = rows.map((row) => outboxEntryToHistory(texts, row))
          return mapped
        },
      },
      query,
    )
  /** The buckets that reach each person, as the buckets cap answers them. */
  const buckets = new Map<string, readonly string[]>([
    [ALICE, [BUCKET_FAMILY]],
    [BOB, [BUCKET_FAMILY, BUCKET_OTHERS]],
  ])
  /** Who may see which camera: only Alice and the admin see camera 104. */
  const seesCamera = new Set([ALICE, 'root'])
  const delivered: string[] = []
  /** One delivered notification, at `at`, to a target. */
  const deliver = async (recordId: string, targetId: string, at: number): Promise<string> => {
    clock.now = at
    await outbox.enqueue([rowInput(recordId, targetId)])
    await outbox.drainOnce()
    const id = `rule-1:${recordId}:${targetId}`
    delivered.push(id)
    return id
  }
  /** What the entry of `deliveryId` is named on the wire: its reference while held, else a digest. */
  const shown = (deliveryId: string): string => opaqueHistoryId(HISTORY_KEY, deliveryId)
  /** The internal delivery id a wire entry id stands for (the specs reason in internal ids). */
  const back = (wireId: string): string => delivered.find((d) => shown(d) === wireId) ?? wireId
  const deps: PersonOwnHistoryDeps = {
    listOwnHistory: listOwn,
    listTargets: async () => TARGETS,
    listReceivedBucketTargetIds: async (userId) => buckets.get(userId) ?? [],
    usersWhoSeeDevice: async (_deviceId, userIds) => userIds.filter((u) => seesCamera.has(u)),
    deliveryIndex: index,
    historyIdKey: async () => HISTORY_KEY,
    logger: makeSilentLogger(),
  }
  const read = (
    person: Person | undefined,
    input: Partial<Parameters<typeof readPersonOwnHistory>[1]> = {},
  ) => {
    const caller: CapCaller | undefined = person
    return readPersonOwnHistory(deps, { caller, ...input })
  }
  /** `read`, with fields a wire client may add to the input that the contract does not have. */
  const readWith = (person: Person, extra: object) =>
    readPersonOwnHistory(deps, Object.assign({ caller: person }, extra))
  return { outbox, outcomes, index, deliver, read, readWith, clock, records, buckets, shown, back }
}

type World = Awaited<ReturnType<typeof world>>

function idsOf(w: World, result: NcOwnHistoryResult): string[] {
  if (result.unchanged) throw new Error('expected entries')
  return result.entries.map((e) => w.back(e.id))
}

const HISTORY_KEY = 'test-history-key'

describe('getOwnHistory: whose rows', () => {
  it("lists the person's own targets' delivered rows only, newest first, with the words as sent", async () => {
    const w = await world()
    const a1 = await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1_000)
    const other = await w.deliver('ev2', appTargetId(BOB_PHONE), T0 + 2_000)
    const a2 = await w.deliver('ev3', appTargetId(ALICE_WATCH), T0 + 3_000)

    const mine = await w.read(PERSON_ALICE)
    if (mine.unchanged) throw new Error('expected entries')
    // Both of Alice's devices, not just one: the person is the unit.
    expect(mine.entries.map((e) => w.back(e.id))).toEqual([a2, a1])
    expect(mine.entries[0]).toMatchObject({
      at: T0 + 3_000,
      title: 'Title ev3',
      body: 'Body ev3',
      deviceId: 104,
      kind: 'object-event',
    })
    expect(idsOf(w, mine)).not.toContain(other)
    // The same store, read as Bob, gives ITS row and none of Alice's.
    expect(idsOf(w, await w.read(PERSON_BOB))).toEqual([other])
  })

  it("the caller's identity decides whose history is read: no input names another user", async () => {
    const w = await world()
    const a = await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1_000)
    const b = await w.deliver('ev2', appTargetId(BOB_PHONE), T0 + 2_000)
    // A field smuggled onto the input (a wire client can send anything) changes nothing.
    const asAlice = await w.readWith(PERSON_ALICE, {
      userId: BOB,
      targetId: appTargetId(BOB_PHONE),
    })
    const asBob = await w.readWith(PERSON_BOB, { userId: ALICE, isAdmin: true })
    expect(idsOf(w, asAlice)).toEqual([a])
    expect(idsOf(w, asBob)).toEqual([b])
    // An administrator reads their OWN history, not everyone's.
    expect(idsOf(w, await w.read(PERSON_ADMIN))).toEqual([])
  })

  it('refuses a call that carries no caller', async () => {
    const w = await world()
    await expect(w.read(undefined)).rejects.toThrow(/signed-in person/)
  })

  it('a member sees a group delivery; a non-member does not', async () => {
    const w = await world()
    const toGroup = await w.deliver('ev1', GROUP_ALICE_BOB, T0 + 1_000)
    const toBobOnly = await w.deliver('ev2', GROUP_BOB_ONLY, T0 + 2_000)
    // Alice (not an admin) is a member of the first group, through her phone.
    expect(idsOf(w, await w.read(PERSON_ALICE))).toEqual([toGroup])
    // Bob is a member of both.
    expect(idsOf(w, await w.read(PERSON_BOB))).toEqual([toBobOnly, toGroup])
    // Carol owns nothing and is in no group: she sees none of it.
    expect(idsOf(w, await w.read(PERSON_CAROL))).toEqual([])
    // An administrator is not a member by being one.
    expect(idsOf(w, await w.read(PERSON_ADMIN))).toEqual([])
  })

  it('a bucket delivery reaches every person the bucket reaches, and nobody else', async () => {
    const w = await world()
    const family = await w.deliver('ev1', BUCKET_FAMILY, T0 + 1_000)
    const others = await w.deliver('ev2', BUCKET_OTHERS, T0 + 2_000)
    expect(idsOf(w, await w.read(PERSON_ALICE))).toEqual([family])
    expect(idsOf(w, await w.read(PERSON_BOB))).toEqual([others, family])
    expect(idsOf(w, await w.read(PERSON_CAROL))).toEqual([])
  })

  it('an audience delivery reaches who the audience means', async () => {
    const w = await world()
    const everyone = await w.deliver('ev1', audienceTargetId('default'), T0 + 1_000)
    const admins = await w.deliver('ev2', audienceTargetId('admins'), T0 + 2_000)
    const camera = await w.deliver('ev3', audienceTargetId('device'), T0 + 3_000)
    // A detection to "Dominevo" reaches everyone; "Admins only" the administrator alone; "whoever
    // sees the device" only who may see camera 104 (Alice and the administrator, not Carol).
    expect(idsOf(w, await w.read(PERSON_ALICE))).toEqual([camera, everyone])
    expect(idsOf(w, await w.read(PERSON_CAROL))).toEqual([everyone])
    expect(idsOf(w, await w.read(PERSON_ADMIN))).toEqual([camera, admins, everyone])
  })

  it('does not list a delivery folded into a group summary', async () => {
    const w = await world()
    const kept = await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1_000)
    const folded = await w.deliver('ev2', appTargetId(ALICE_PHONE), T0 + 2_000)
    // A folded member settles `sent` once its summary is delivered: the row carries `groupedInto`.
    const rows = w.records.records.kind(ncDurableRecordKinds.outbox)
    const row = await rows.get(folded)
    if (row === null) throw new Error('the row is stored')
    const payload = row.data['payload']
    await rows.put({
      id: folded,
      deviceId: 104,
      data: {
        ...row.data,
        payload: {
          ...(typeof payload === 'object' ? payload : {}),
          groupedInto: 'summary-1',
        },
      },
    })
    expect(idsOf(w, await w.read(PERSON_ALICE))).toEqual([kept])
  })

  it('lists neither a deleted, a dead nor a still pending delivery', async () => {
    const w = await world()
    const kept = await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1_000)
    const deleted = await w.deliver('ev2', appTargetId(ALICE_PHONE), T0 + 2_000)
    await w.outbox.deleteEntry(deleted)
    w.outcomes.set('ev3', { ok: false, error: 'gone', permanent: true })
    await w.deliver('ev3', appTargetId(ALICE_PHONE), T0 + 3_000)
    w.outcomes.set('ev4', { ok: false, error: 'later', permanent: false })
    await w.deliver('ev4', appTargetId(ALICE_PHONE), T0 + 4_000)
    expect(idsOf(w, await w.read(PERSON_ALICE))).toEqual([kept])
  })
})

describe('getOwnHistory: paging and the unchanged path', () => {
  it('pages with a cursor, ends without one, and never repeats a row', async () => {
    const w = await world()
    const ids: string[] = []
    for (let i = 1; i <= 5; i++)
      ids.push(await w.deliver(`ev${i}`, appTargetId(ALICE_PHONE), T0 + i * 1_000))
    const newest = [...ids].reverse()

    const first = await w.read(PERSON_ALICE, { limit: 2 })
    if (first.unchanged) throw new Error('expected entries')
    expect(first.entries.map((e) => w.back(e.id))).toEqual(newest.slice(0, 2))
    expect(first.nextCursor).toBeDefined()
    const second = await w.read(PERSON_ALICE, {
      limit: 2,
      cursor: first.nextCursor,
    })
    if (second.unchanged) throw new Error('expected entries')
    expect(second.entries.map((e) => w.back(e.id))).toEqual(newest.slice(2, 4))
    const third = await w.read(PERSON_ALICE, {
      limit: 2,
      cursor: second.nextCursor,
    })
    if (third.unchanged) throw new Error('expected entries')
    expect(third.entries.map((e) => w.back(e.id))).toEqual(newest.slice(4))
    expect(third.nextCursor).toBeUndefined()
  })

  it('pages through rows that share one millisecond', async () => {
    const w = await world()
    const ids: string[] = []
    for (let i = 1; i <= 4; i++) ids.push(await w.deliver(`ev${i}`, appTargetId(ALICE_PHONE), T0))
    const seen: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 6; page++) {
      const out = await w.read(PERSON_ALICE, {
        limit: 1,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      if (out.unchanged) throw new Error('expected entries')
      seen.push(...out.entries.map((e) => w.back(e.id)))
      cursor = out.nextCursor
      if (cursor === undefined) break
    }
    expect([...seen].sort()).toEqual([...ids].sort())
  })

  it('refuses a cursor this hub did not issue', async () => {
    const w = await world()
    await expect(w.read(PERSON_ALICE, { cursor: 'not-a-cursor' })).rejects.toThrow(/cursor/)
  })

  it('answers unchanged for the revision it gave, and a new row changes it', async () => {
    const w = await world()
    await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1_000)
    const first = await w.read(PERSON_ALICE)
    if (first.unchanged) throw new Error('expected entries')
    expect(await w.read(PERSON_ALICE, { ifChangedSince: first.revision })).toEqual({
      unchanged: true,
    })
    // Another device's delivery does not move this device's revision.
    await w.deliver('ev2', appTargetId(BOB_PHONE), T0 + 2_000)
    expect(await w.read(PERSON_ALICE, { ifChangedSince: first.revision })).toEqual({
      unchanged: true,
    })
    await w.deliver('ev3', appTargetId(ALICE_PHONE), T0 + 3_000)
    const changed = await w.read(PERSON_ALICE, { ifChangedSince: first.revision })
    if (changed.unchanged) throw new Error('expected a new answer')
    expect(changed.revision).not.toBe(first.revision)
    expect(changed.entries).toHaveLength(2)
  })
})

describe('getOwnHistory: the entry id never spells the internal delivery id (planning#1404)', () => {
  it('is a stable keyed digest of the outbox id, with the dlv_ reference beside it only while the delivery is held', async () => {
    const w = await world()
    const id = await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1_000)
    const before = await w.read(PERSON_ALICE)
    if (before.unchanged) throw new Error('expected entries')
    const stableId = before.entries[0]?.id ?? ''
    expect(stableId).toMatch(/^own_[A-Za-z0-9_-]{22}$/)
    expect(stableId).not.toContain('rule-1')
    expect(stableId).not.toContain(id)
    expect(before.entries[0]?.ref).toBeUndefined()
    const ref = w.index.register({
      deliveryId: id,
      ownerUserId: ALICE,
      cameraDeviceId: 104,
      media: [],
    })
    const held = await w.read(PERSON_ALICE)
    if (held.unchanged) throw new Error('expected entries')
    expect(held.entries[0]?.id).toBe(stableId)
    expect(held.entries[0]?.ref).toBe(ref)
  })

  it('differs under another key: the digest is keyed, not a bare hash', () => {
    expect(opaqueHistoryId('k1', 'rule-1:ev1:t')).not.toBe(opaqueHistoryId('k2', 'rule-1:ev1:t'))
    expect(opaqueHistoryId('k1', 'rule-1:ev1:t')).toBe(opaqueHistoryId('k1', 'rule-1:ev1:t'))
  })

  it('the next-page cursor names the row by the digest, never by the internal id', async () => {
    const w = await world()
    const first = await w.deliver('ev1', appTargetId(ALICE_PHONE), T0)
    await w.deliver('ev2', appTargetId(ALICE_PHONE), T0)
    const page = await w.read(PERSON_ALICE, { limit: 1 })
    if (page.unchanged) throw new Error('expected entries')
    const cursor = page.nextCursor ?? ''
    expect(cursor).not.toBe('')
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8')
    expect(decoded).not.toContain('rule-1')
    expect(decoded).not.toContain(first)
    expect(decoded).toContain('own_')
  })
})

describe('getOwnHistory: the thumbnail', () => {
  it('is the hub artifact reference of the still, for a delivery the index holds one of, for its owner', async () => {
    const w = await world()
    const id = await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1_000)
    const bare = await w.deliver('ev2', appTargetId(ALICE_PHONE), T0 + 2_000)
    w.index.register({
      deliveryId: id,
      ownerUserId: ALICE,
      cameraDeviceId: 104,
      media: [
        { kind: 'clip', artifactId: `art_${'C'.repeat(22)}` },
        { kind: 'still', artifactId: STILL_ID },
      ],
    })
    const out = await w.read(PERSON_ALICE)
    if (out.unchanged) throw new Error('expected entries')
    expect(out.entries.find((e) => e.id === w.shown(id))?.thumbnail).toBe(`artifact:${STILL_ID}`)
    // A delivery the index does not hold has no thumbnail (never an empty link).
    expect(out.entries.find((e) => e.id === w.shown(bare))?.thumbnail).toBeUndefined()
  })

  it('is absent when the delivery was addressed to someone else', async () => {
    const w = await world()
    const id = await w.deliver('ev1', appTargetId(ALICE_PHONE), T0 + 1_000)
    w.index.register({
      deliveryId: id,
      ownerUserId: 'mallory',
      media: [{ kind: 'still', artifactId: 'a-still' }],
    })
    const out = await w.read(PERSON_ALICE)
    if (out.unchanged) throw new Error('expected entries')
    expect(out.entries[0]?.thumbnail).toBeUndefined()
  })
})
