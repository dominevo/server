/**
 * Personal notification groups (planning#1259 S2.6): a person creates, edits and deletes their own
 * groups, holding only their own notifiers; an administrator sees and edits every group.
 *
 * Disarm: make `guardGroupWrites` a pass-through -> the member, unreadable, limit, marker cases
 * fail; let `mayActOnGroup` return `caller.isAdmin` only -> the owner cases fail; let it return
 * true -> the foreign cases fail; drop the delivery re-check -> the re-owned member case fails;
 * drop the `groupIds` filter of the history read -> the history case fails.
 */
import { ownerStandingFrom } from '../group-owner-standing.js'
import {
  type CapCaller,
  GROUP_MAGIC_CODE_CALLER_ID,
  type IScopedLogger,
  type NotificationTargetRef,
  type NotificationTargetsRead,
  type SendResult,
  type Target,
  NotificationTargetStore,
  listNotificationTargets,
  TARGET_OWNER_KEY,
  makeInMemoryRecords,
  targetOwnerOf,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { GROUP_CAPS, groupRecordKinds, groupTargetKind } from '../group-descriptor.js'
import { createGroupDoor } from '../group-instances.js'
import { createGroupQueue } from '../group-queue.js'
import { withGroupLook } from '../group-look-instances.js'
import { createGroupMagicCodeService, groupMagicCodeRecordKinds } from '../group-magic-code.js'
import { createGroupNotificationOutputProvider } from '../group-notification-output.js'
import { groupPostRecordKinds } from '../group-post-records.js'
import { GroupPostStore } from '../group-post-store.js'
import { createNotificationGroupsProvider } from '../group-posts-provider.js'
import { NO_OWN_GROUPS } from './support/no-own-groups.js'
import { GroupSendLimiter } from '../group-send-limiter.js'
import { MemberLedger } from '../member-ledger.js'
import type { GroupImageService } from '../group-image.js'

const warn = vi.fn()
const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

const ADMIN: CapCaller = { userId: 'root', isAdmin: true }
const ANN: CapCaller = { userId: 'ann', isAdmin: false }
const BOB: CapCaller = { userId: 'bob', isAdmin: false }

const NO_IMAGES: GroupImageService = {
  requestUpload: async () => ({ ok: false, reason: 'no-image' }),
  importUrl: async () => ({ ok: false, reason: 'no-image' }),
  setImage: async () => ({ ok: false, reason: 'no-image' }),
  setCrop: async () => ({ ok: false, reason: 'no-image' }),
  clear: async () => ({ ok: true, image: null }),
  release: async () => undefined,
  reconcile: async () => undefined,
}
const NO_ARTIFACTS = {
  importUrl: async () => ({ ok: false as const, reason: 'url-invalid' as const }),
  setOwned: async () => ({ committed: [], deleted: 0, skipped: [] }),
}

function target(id: string, ownerUserId?: string, kind = 'dominevo-app'): NotificationTargetRef {
  return {
    id,
    name: id,
    kind,
    addonId: `addon-${kind}`,
    enabled: true,
    ...(ownerUserId !== undefined ? { ownerUserId } : {}),
  }
}

interface WorldOptions {
  readonly targets?: NotificationTargetRef[]
  readonly unreadable?: NotificationTargetsRead['unreadable']
  /** The users the directory still holds; `'unreadable'` is a directory read that failed. Default: everyone. */
  readonly users?: string[] | 'unreadable'
  /** Users the directory holds but has disabled; a mutable list. */
  readonly disabled?: string[]
  /** The administrators of the directory; a mutable list so a spec can demote one. */
  readonly admins?: string[]
}

type World = Awaited<ReturnType<typeof world>>

async function world(options: WorldOptions = {}) {
  const records = await makeRecordsAccessForOwner('core-notifier')
  await records.declare(groupRecordKinds)
  const store = NotificationTargetStore.of(records, 'core-notifier', groupRecordKinds, [
    groupTargetKind(),
  ])
  const known = {
    targets: options.targets ?? [
      target('ann-phone', 'ann'),
      target('ann-tablet', 'ann'),
      target('bob-phone', 'bob'),
      target('system-chat', undefined, 'zentik'),
    ],
    unreadable: options.unreadable ?? [],
  }
  const admins = options.admins ?? ['root']
  let next = 0
  const writes = createGroupQueue()
  const door = createGroupDoor({
    records,
    store,
    writes,
    logger,
    breakGlassAdmin: async () => 'root',
    mintId: () => `g-${++next}`,
    isAdministrator: async (userId) => admins.includes(userId),
    readTargets: async () => ({ targets: known.targets, unreadable: known.unreadable }),
  })
  const sent: string[] = []
  const output = createGroupNotificationOutputProvider({
    store,
    listTargets: async () => ({ targets: known.targets, unreadable: known.unreadable }),
    listMemberKinds: async () => [
      { kind: 'dominevo-app', caps: { ...GROUP_CAPS } },
      { kind: 'zentik', caps: { ...GROUP_CAPS } },
    ],
    sendToMember: async (input): Promise<SendResult> => {
      sent.push(input.targetId)
      return { success: true }
    },
    readAlarmState: async () => null,
    ownerIsAdministrator: async (userId) => admins.includes(userId),
    ledger: new MemberLedger({ now: () => 0 }),
    now: () => 0,
    logger,
  })
  const memory = makeInMemoryRecords('core-notifier', { now: () => 1_000 })
  await memory.records.declare(groupPostRecordKinds)
  await memory.records.declare(groupMagicCodeRecordKinds)
  const codes = createGroupMagicCodeService(memory.records, {
    groups: store,
    logger,
    now: () => 1,
  })
  const standing = ownerStandingFrom(async () => {
    if (options.users === 'unreadable') throw new Error('directory down')
    const held = options.users ?? ['ann', 'bob', 'root']
    return held.map((id) => ({
      id,
      isAdmin: admins.includes(id),
      disabled: options.disabled?.includes(id) ?? false,
    }))
  }, logger)
  let post = 0
  const provider = createNotificationGroupsProvider({
    keepContent: async () => ({ ok: true }),
    moreWords: async () => ({
      text: (left: number) => `and ${left} more`,
      closed: (left: number | null) => `plus ${left ?? 'some'}`,
    }),
    own: NO_OWN_GROUPS,
    groups: store,
    deliver: output.deliver,
    posts: GroupPostStore.of(memory.records),
    limiter: new GroupSendLimiter({ burst: 50, refillMs: 60_000 }),
    senderLimiter: new GroupSendLimiter({ burst: 50, refillMs: 60_000 }),
    images: NO_IMAGES,
    codes,
    ownerActive: standing.isActive,
    artifacts: NO_ARTIFACTS,
    now: () => 5_000,
    newId: () => `post-${++post}`,
    logger,
  })
  const create = (caller: CapCaller, members: string[], name = 'G') =>
    door.createInstance({
      name,
      kind: 'group',
      values: { members: members.map((targetId) => ({ targetId })) },
      caller,
    })
  return { door, writes, store, provider, codes, sent, known, create, output, admins }
}

describe('a person writes their own group', () => {
  it("holds only the person's own notifiers, and the group is stamped to them", async () => {
    const w = await world()
    const created = await w.create(ANN, ['ann-phone', 'ann-tablet'])
    const row = await w.door.getInstance({ id: created.id })
    expect(row === null ? null : targetOwnerOf(row)).toBe('ann')
    expect((await w.store.getById(created.id))?.config['personal']).toBe(true)
  })

  it("refuses another user's notifier at create and at update, typed member-not-owned", async () => {
    const w = await world()
    await expect(w.create(ANN, ['bob-phone'])).rejects.toMatchObject({
      message: expect.stringContaining('bob-phone'),
    })
    const own = await w.create(ANN, ['ann-phone'])
    await expect(
      w.door.updateInstance({
        id: own.id,
        values: { members: [{ targetId: 'ann-phone' }, { targetId: 'bob-phone' }] },
        caller: ANN,
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('bob-phone') })
  })

  it('refuses an ownerless (system) or unknown notifier as well', async () => {
    const w = await world()
    await expect(w.create(ANN, ['system-chat'])).rejects.toThrow(/system-chat/)
    await expect(w.create(ANN, ['nope'])).rejects.toThrow(/nope/)
  })

  it('refuses a notifier it could not read, never accepts it unread (member-unverifiable)', async () => {
    const w = await world({
      targets: [target('ann-phone', 'ann')],
      unreadable: [{ addonId: 'addon-zentik', error: 'timeout' }],
    })
    await expect(w.create(ANN, ['hidden-1'])).rejects.toMatchObject({
      message: expect.stringContaining('could not be checked'),
    })
    expect((await w.store.list()).length).toBe(0)
  })

  it("answers the same for somebody else's notifier and a missing one while a holder is unreadable", async () => {
    const w = await world({ unreadable: [{ addonId: 'addon-zentik', error: 'timeout' }] })
    for (const targetId of ['bob-phone', 'system-chat', 'nothing']) {
      await expect(w.create(ANN, [targetId])).rejects.toMatchObject({
        i18nCode: 'notification-group.member-unverifiable',
      })
    }
    await expect(w.create(ANN, ['ann-phone'])).resolves.toMatchObject({ id: expect.any(String) })
  })

  it('refuses a 51st group, typed limit-reached', async () => {
    const w = await world()
    for (let i = 0; i < 50; i += 1) await w.create(ANN, ['ann-phone'], `G${i}`)
    await expect(w.create(ANN, ['ann-phone'], 'one-too-many')).rejects.toMatchObject({
      message: expect.stringContaining('50'),
    })
    await w.create(BOB, ['bob-phone'])
  })

  it('holds the limit under concurrent creates', async () => {
    const w = await world()
    const results = await Promise.allSettled(
      Array.from({ length: 60 }, (_, i) => w.create(ANN, ['ann-phone'], `C${i}`)),
    )
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(50)
    expect((await w.store.list()).filter((g) => g.config[TARGET_OWNER_KEY] === 'ann')).toHaveLength(
      50,
    )
  })

  it('refuses a hand-over to an owner who already holds 50, typed limit-reached', async () => {
    const w = await world()
    for (let i = 0; i < 50; i += 1) await w.create(BOB, ['bob-phone'], `B${i}`)
    const hers = await w.create(ANN, ['ann-phone'])
    await expect(
      w.door.updateInstance({ id: hers.id, values: { [TARGET_OWNER_KEY]: 'bob' }, caller: ADMIN }),
    ).rejects.toMatchObject({ message: expect.stringContaining('50') })
    expect((await w.store.getById(hers.id))?.config[TARGET_OWNER_KEY]).toBe('ann')
  })

  it('never passes 50 when hand-overs race for the last slot', async () => {
    const w = await world()
    for (let i = 0; i < 49; i += 1) await w.create(BOB, ['bob-phone'], `B${i}`)
    const hers = await Promise.all(
      Array.from({ length: 5 }, (_, i) => w.create(ANN, ['ann-phone'], `A${i}`)),
    )
    await Promise.allSettled([
      ...hers.map((g) =>
        w.door.updateInstance({
          id: g.id,
          values: { [TARGET_OWNER_KEY]: 'bob', members: [{ targetId: 'bob-phone' }] },
          caller: ADMIN,
        }),
      ),
    ])
    expect((await w.store.list()).filter((g) => g.config[TARGET_OWNER_KEY] === 'bob')).toHaveLength(
      50,
    )
  })

  it('refuses a nested group', async () => {
    const w = await world()
    const inner = await w.create(ANN, ['ann-phone'])
    await expect(w.create(ANN, [inner.id])).rejects.toThrow()
    expect(await w.store.list()).toHaveLength(1)
  })

  it('takes the marker and the owner from the session, never from the input', async () => {
    const w = await world()
    const created = await w.door.createInstance({
      name: 'sneaky',
      kind: 'group',
      values: { members: [], personal: false, [TARGET_OWNER_KEY]: 'bob' },
      caller: ANN,
    })
    const stored = await w.store.getById(created.id)
    expect(stored?.config['personal']).toBe(true)
    expect(stored?.config[TARGET_OWNER_KEY]).toBe('ann')
    // An administrator cannot clear the marker either.
    await w.door.updateInstance({ id: created.id, values: { personal: false }, caller: ADMIN })
    expect((await w.store.getById(created.id))?.config['personal']).toBe(true)
  })

  it("keeps an administrator editing the group to the owner's own notifiers", async () => {
    const w = await world()
    const created = await w.create(ANN, ['ann-phone'])
    await expect(
      w.door.updateInstance({
        id: created.id,
        values: { members: [{ targetId: 'bob-phone' }] },
        caller: ADMIN,
      }),
    ).rejects.toThrow(/bob-phone/)
    await w.door.updateInstance({
      id: created.id,
      values: { members: [{ targetId: 'ann-tablet' }] },
      caller: ADMIN,
    })
  })
})

describe('who sees and changes which group', () => {
  it('lists a person only their own groups and an administrator every one', async () => {
    const w = await world()
    await w.create(ANN, ['ann-phone'])
    await w.create(BOB, ['bob-phone'])
    await w.create(ADMIN, ['system-chat'])
    const names = async (caller: CapCaller) =>
      (await w.door.listInstances({ caller })).map((row) => row.id)
    expect(await names(ANN)).toHaveLength(1)
    expect(await names(BOB)).toHaveLength(1)
    expect(await names(ADMIN)).toHaveLength(3)
  })

  it("refuses a person to change or delete another person's group; an administrator may", async () => {
    const w = await world()
    const bobs = await w.create(BOB, ['bob-phone'])
    await expect(
      w.door.updateInstance({ id: bobs.id, values: { glyph: 'x' }, caller: ANN }),
    ).rejects.toThrow()
    await expect(w.door.deleteInstance({ id: bobs.id, caller: ANN })).rejects.toThrow()
    expect(await w.store.getById(bobs.id)).not.toBeNull()
    await w.door.deleteInstance({ id: bobs.id, caller: ADMIN })
    expect(await w.store.getById(bobs.id)).toBeNull()
  })

  it("leaves a deleted user's group to the administrators, nobody else can claim it", async () => {
    const w = await world()
    const gone = await w.create({ userId: 'deleted-user', isAdmin: false }, [])
    expect((await w.door.listInstances({ caller: ANN })).map((r) => r.id)).not.toContain(gone.id)
    expect((await w.door.listInstances({ caller: ADMIN })).map((r) => r.id)).toContain(gone.id)
    await w.door.deleteInstance({ id: gone.id, caller: ADMIN })
    expect(await w.store.getById(gone.id)).toBeNull()
  })

  it('reads a group with no owner and no marker as an administrator group, members unrestricted', async () => {
    const w = await world()
    const legacy: Target = {
      id: 'legacy',
      name: 'Old',
      kind: 'group',
      addonId: 'core-notifier',
      enabled: true,
      config: { members: [{ targetId: 'bob-phone' }, { targetId: 'system-chat' }] },
    }
    await w.store.upsert(legacy)
    expect((await w.door.listInstances({ caller: ANN })).map((r) => r.id)).not.toContain('legacy')
    await w.door.updateInstance({
      id: 'legacy',
      values: { members: [{ targetId: 'bob-phone' }] },
      caller: ADMIN,
    })
    await expect(
      w.provider.post({ groupId: 'legacy', message: { body: 'x' }, caller: ANN }),
    ).rejects.toThrow()
    const summary = await w.provider.post({
      groupId: 'legacy',
      message: { body: 'x' },
      caller: ADMIN,
    })
    expect(summary).toMatchObject({ sent: 1, skipped: 0 })
  })
})

describe('one gate: an administrator or the owner', () => {
  it('lets the owner and an administrator post, refuses another person, typed not-allowed', async () => {
    const w = await world()
    const mine = await w.create(ANN, ['ann-phone'])
    await expect(
      w.provider.post({ groupId: mine.id, message: { body: 'x' }, caller: ANN }),
    ).resolves.toMatchObject({ sent: 1 })
    await expect(
      w.provider.post({ groupId: mine.id, message: { body: 'x' }, caller: ADMIN }),
    ).resolves.toMatchObject({ sent: 1 })
    await expect(
      w.provider.post({ groupId: mine.id, message: { body: 'x' }, caller: BOB }),
    ).rejects.toMatchObject({ message: expect.stringContaining('owner') })
  })

  it('answers a missing group to a person exactly like a foreign one (no existence leak)', async () => {
    const w = await world()
    const mine = await w.create(ANN, ['ann-phone'])
    const message = async (groupId: string) =>
      w.provider
        .post({ groupId, message: { body: 'x' }, caller: BOB })
        .catch((e: Error) => e.message)
    expect(await message('missing')).toBe(await message(mine.id))
  })

  it('reveals, rotates and revokes the magic code for the owner and an administrator only', async () => {
    const w = await world()
    const mine = await w.create(ANN, ['ann-phone'])
    await expect(
      w.provider.rotateMagicCode({ groupId: mine.id, caller: ANN }),
    ).resolves.toHaveProperty('code')
    await expect(
      w.provider.revealMagicCode({ groupId: mine.id, caller: ADMIN }),
    ).resolves.toHaveProperty('code')
    for (const call of [
      () => w.provider.revealMagicCode({ groupId: mine.id, caller: BOB }),
      () => w.provider.rotateMagicCode({ groupId: mine.id, caller: BOB }),
      () => w.provider.revokeMagicCode({ groupId: mine.id, caller: BOB }),
    ]) {
      await expect(call()).rejects.toMatchObject({ message: expect.stringContaining('owner') })
    }
  })

  it('tells who may manage a group that it has a code, without the code and without a reveal in the log', async () => {
    const w = await world()
    const mine = await w.create(ANN, ['ann-phone'])
    const { code } = await w.provider.rotateMagicCode({ groupId: mine.id, caller: ANN })
    const info = vi.spyOn(logger, 'info')
    const door = withGroupLook(w.door, {
      readMemberKinds: async () => ({ kinds: new Map(), complete: true }),
      groupsWithCode: () => w.codes.issued(),
      logger,
    })
    for (const caller of [ANN, ADMIN]) {
      const rows = await door.listInstances({ caller })
      expect(rows.find((r) => r.id === mine.id)?.formValues['hasMagicCode']).toBe(true)
      expect(JSON.stringify(rows)).not.toContain(code)
    }
    expect(await door.listInstances({ caller: BOB })).toEqual([])
    expect(info).not.toHaveBeenCalled()
    info.mockRestore()
    await w.provider.revokeMagicCode({ groupId: mine.id, caller: ANN })
    const [after] = await door.listInstances({ caller: ANN })
    expect(after?.formValues['hasMagicCode']).toBe(false)
  })

  it("shows the history of a person's own groups only; an administrator sees all", async () => {
    const w = await world()
    const mine = await w.create(ANN, ['ann-phone'])
    const bobs = await w.create(BOB, ['bob-phone'])
    await w.provider.post({ groupId: mine.id, message: { body: 'a' }, caller: ANN })
    await w.provider.post({ groupId: bobs.id, message: { body: 'b' }, caller: BOB })
    const ids = async (caller: CapCaller, groupId?: string) =>
      (
        await w.provider.history({
          limit: 10,
          caller,
          ...(groupId !== undefined ? { groupId } : {}),
        })
      ).posts.map((p) => p.groupId)
    expect(await ids(ANN)).toEqual([mine.id])
    expect(await ids(ADMIN)).toHaveLength(2)
    await expect(ids(ANN, bobs.id)).rejects.toThrow()
  })
})

describe("a rule can target only the caller's own group", () => {
  it('lists a personal group with its owner, the id a notification rule is checked against', async () => {
    const w = await world()
    const mine = await w.create(ANN, ['ann-phone'])
    const bobs = await w.create(BOB, ['bob-phone'])
    const read = await listNotificationTargets({
      capabilities: { getCapability: { query: async () => ({ providers: ['core-notifier'] }) } },
      integrationInstances: {
        describe: { query: async () => w.door.describe() },
        listInstances: { query: async () => w.door.listInstances({}) },
      },
    })
    const owned = (userId: string) =>
      read.targets.filter((t) => t.ownerUserId === userId).map((t) => t.id)
    expect(owned('ann')).toEqual([mine.id])
    expect(owned('bob')).toEqual([bobs.id])
  })
})

describe("an administrator's own personal group", () => {
  async function personalOfRoot() {
    const targets = [target('root-phone', 'root'), target('ann-phone', 'ann')]
    const w = await world({ targets })
    // As `notificationGroups.createOwn` asks for it: the administrator, as a person.
    const { id } = await w.create({ userId: 'root', isAdmin: false }, ['root-phone'])
    return { w, id }
  }
  const members = (targetId: string) => ({ members: [{ targetId }] })

  it.each([
    ['the owner, as an administrator', ADMIN],
    ['another administrator', { userId: 'boss', isAdmin: true }],
    ['the hub itself', undefined],
  ])('stays personal when %s saves it through the instance door', async (_who, caller) => {
    const { w, id } = await personalOfRoot()
    await w.door.updateInstance({ id, name: 'Renamed', values: members('root-phone'), caller })
    expect(await w.store.getById(id)).toMatchObject({
      name: 'Renamed',
      config: { personal: true, ownerUserId: 'root' },
    })
    await expect(
      w.door.updateInstance({ id, values: members('ann-phone'), caller }),
    ).rejects.toMatchObject({ i18nCode: 'notification-group.member-not-owned' })
  })

  it('becomes a house group only when it is handed over to another administrator', async () => {
    const { w, id } = await personalOfRoot()
    w.admins.push('boss')
    await w.door.updateInstance({ id, values: { [TARGET_OWNER_KEY]: 'boss' }, caller: ADMIN })
    expect((await w.store.getById(id))?.config['personal']).toBe(false)
  })
})

describe('a group something else is writing', () => {
  it.each([
    ['a change', (w: World, id: string) => w.door.updateInstance({ id, name: 'N', values: {}, caller: ANN })],
    [
      'a hand-over',
      (w: World, id: string) =>
        w.door.updateInstance({ id, values: { [TARGET_OWNER_KEY]: 'root' }, caller: ADMIN }),
    ],
    [
      'the switch',
      (w: World, id: string) => w.door.setInstanceEnabled({ id, enabled: false, caller: ANN }),
    ],
    ['a delete', (w: World, id: string) => w.door.deleteInstance({ id, caller: ANN })],
  ])('makes %s wait for it', async (_what, write) => {
    const w = await world()
    const { id } = await w.create(ANN, ['ann-phone'])
    const before = await w.store.getById(id)
    let finish: () => void = () => undefined
    const other = w.writes(id, () => new Promise<void>((resolve) => (finish = resolve)))
    const asked = write(w, id)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(await w.store.getById(id)).toEqual(before)
    finish()
    await Promise.all([other, asked])
    expect(await w.store.getById(id)).not.toEqual(before)
  })
})

describe('an administrator changes who owns a group', () => {
  const asAnn = (w: Awaited<ReturnType<typeof world>>, extra: Record<string, unknown>) =>
    w.door.createInstance({
      name: 'For ann',
      kind: 'group',
      values: { members: [{ targetId: 'ann-phone' }], [TARGET_OWNER_KEY]: 'ann', ...extra },
      caller: ADMIN,
    })

  it("an administrator create naming a user makes a personal group held to that user's notifiers", async () => {
    const w = await world()
    const made = await asAnn(w, {})
    expect((await w.store.getById(made.id))?.config['personal']).toBe(true)
    await expect(asAnn(w, { members: [{ targetId: 'bob-phone' }] })).rejects.toThrow(/bob-phone/)
    await expect(asAnn(w, { members: [{ targetId: 'system-chat' }] })).rejects.toThrow(
      /system-chat/,
    )
  })

  it('a duplicate of a personal group (marker and owner copied in) stays personal and checked', async () => {
    const w = await world()
    const original = await w.create(ANN, ['ann-phone'])
    const stored = await w.store.getById(original.id)
    const copy = await w.door.createInstance({
      name: 'Copy',
      kind: 'group',
      values: { ...stored?.config, members: [{ targetId: 'ann-phone' }] },
      caller: ADMIN,
    })
    expect((await w.store.getById(copy.id))?.config['personal']).toBe(true)
    await expect(
      w.door.createInstance({
        name: 'Copy 2',
        kind: 'group',
        values: { ...stored?.config, members: [{ targetId: 'bob-phone' }] },
        caller: ADMIN,
      }),
    ).rejects.toThrow(/bob-phone/)
  })

  it('a hand-over checks the members against the NEW owner, naming the member that is not theirs', async () => {
    const w = await world()
    const adminsGroup = await w.create(ADMIN, ['bob-phone', 'ann-phone'])
    await expect(
      w.door.updateInstance({
        id: adminsGroup.id,
        values: { [TARGET_OWNER_KEY]: 'ann' },
        caller: ADMIN,
      }),
    ).rejects.toThrow(/bob-phone/)
    await w.door.updateInstance({
      id: adminsGroup.id,
      values: { [TARGET_OWNER_KEY]: 'ann', members: [{ targetId: 'ann-phone' }] },
      caller: ADMIN,
    })
    const handed = await w.store.getById(adminsGroup.id)
    expect(handed?.config['personal']).toBe(true)
    expect(handed?.config[TARGET_OWNER_KEY]).toBe('ann')
  })

  it('a hand-over back to an administrator makes it an administrator group again', async () => {
    const w = await world()
    const mine = await w.create(ANN, ['ann-phone'])
    await w.door.updateInstance({
      id: mine.id,
      values: { [TARGET_OWNER_KEY]: 'root' },
      caller: ADMIN,
    })
    expect((await w.store.getById(mine.id))?.config['personal']).toBe(false)
    await w.door.updateInstance({
      id: mine.id,
      values: { members: [{ targetId: 'bob-phone' }] },
      caller: ADMIN,
    })
  })

  it("a demoted administrator's group is held to their own notifiers at delivery", async () => {
    const w = await world({ admins: ['root', 'ann'] })
    const hers = await w.create({ userId: 'ann', isAdmin: true }, ['ann-phone', 'bob-phone'])
    expect((await w.store.getById(hers.id))?.config['personal']).not.toBe(true)
    w.admins.splice(w.admins.indexOf('ann'), 1)
    const summary = await w.provider.post({ groupId: hers.id, message: { body: 'x' }, caller: ANN })
    expect(w.sent).toEqual(['ann-phone'])
    expect(summary).toMatchObject({ sent: 1, skipped: 1 })
  })
})

describe("a deleted user's group stops posting", () => {
  it('refuses a post by token or by magic code once the owner is gone, and keeps the group for administrators', async () => {
    const live = ['ann', 'root']
    const w = await world({ users: live })
    const mine = await w.create(ANN, ['ann-phone'])
    const { code } = await w.provider.rotateMagicCode({ groupId: mine.id, caller: ANN })
    await expect(
      w.provider.post({
        magicCode: code,
        message: { body: 'x' },
        caller: { userId: GROUP_MAGIC_CODE_CALLER_ID, isAdmin: false },
      }),
    ).resolves.toMatchObject({ sent: 1 })
    live.splice(live.indexOf('ann'), 1)
    w.sent.length = 0
    await expect(
      w.provider.post({
        magicCode: code,
        message: { body: 'x' },
        caller: { userId: GROUP_MAGIC_CODE_CALLER_ID, isAdmin: false },
      }),
    ).rejects.toThrow()
    await expect(
      w.provider.post({
        groupId: mine.id,
        message: { body: 'x' },
        caller: { ...ANN, viaToken: true },
      }),
    ).rejects.toThrow()
    expect(w.sent).toEqual([])
    expect((await w.door.listInstances({ caller: ADMIN })).map((r) => r.id)).toContain(mine.id)
  })

  it('a magic code reaches only its own group, whatever other group the request names', async () => {
    const w = await world()
    const hers = await w.create(ANN, ['ann-phone'])
    const his = await w.create(BOB, ['bob-phone'])
    const { code } = await w.provider.rotateMagicCode({ groupId: hers.id, caller: ANN })
    await w.provider.post({
      magicCode: code,
      groupId: his.id,
      message: { body: 'x' },
      caller: { userId: GROUP_MAGIC_CODE_CALLER_ID, isAdmin: false },
    })
    expect(w.sent).toEqual(['ann-phone'])
  })

  it("a disabled user's group stops posting like a deleted one's, and stays listed", async () => {
    const disabled: string[] = []
    const w = await world({ disabled })
    const mine = await w.create(ANN, ['ann-phone'])
    const { code } = await w.provider.rotateMagicCode({ groupId: mine.id, caller: ANN })
    disabled.push('ann')
    await expect(
      w.provider.post({
        magicCode: code,
        message: { body: 'x' },
        caller: { userId: GROUP_MAGIC_CODE_CALLER_ID, isAdmin: false },
      }),
    ).rejects.toThrow()
    await expect(
      w.provider.post({
        groupId: mine.id,
        message: { body: 'x' },
        caller: { ...ANN, viaToken: true },
      }),
    ).rejects.toThrow()
    expect(w.sent).toEqual([])
    expect((await w.door.listInstances({ caller: ADMIN })).map((r) => r.id)).toContain(mine.id)
  })

  it('never disables a group because the user list could not be read (D49)', async () => {
    const w = await world({ users: 'unreadable' })
    const mine = await w.create(ANN, ['ann-phone'])
    await expect(
      w.provider.post({ groupId: mine.id, message: { body: 'x' }, caller: ANN }),
    ).resolves.toMatchObject({ sent: 1 })
  })

  it('does not ask for the owner of an administrator group', async () => {
    const w = await world({ users: [] })
    const admins = await w.create(ADMIN, ['system-chat'])
    await expect(
      w.provider.post({ groupId: admins.id, message: { body: 'x' }, caller: ADMIN }),
    ).resolves.toMatchObject({ sent: 1 })
  })
})

describe('delivery re-checks ownership', () => {
  it('skips a member that changed owner, member-not-owned, logged with its deviceId; an administrator group is untouched', async () => {
    const w = await world()
    const mine = await w.create(ANN, ['ann-phone', 'ann-tablet'])
    // ann-tablet moves to bob after the group was saved.
    w.known.targets.splice(
      w.known.targets.findIndex((t) => t.id === 'ann-tablet'),
      1,
      target('ann-tablet', 'bob'),
    )
    warn.mockClear()
    const summary = await w.provider.post({ groupId: mine.id, message: { body: 'x' }, caller: ANN })
    expect(w.sent).toEqual(['ann-phone'])
    expect(summary).toMatchObject({ sent: 1, skipped: 1 })
    const skipped = (await w.provider.history({ limit: 5, caller: ANN })).posts[0]?.members.find(
      (m) => m.targetId === 'ann-tablet',
    )
    expect(skipped).toMatchObject({ status: 'skipped', detail: 'member-not-owned' })
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('member-not-owned'),
      expect.objectContaining({ tags: expect.objectContaining({ groupId: mine.id }) }),
    )
    // A delivery about a device carries that device's tag on the same line.
    warn.mockClear()
    const group = await w.store.getById(mine.id)
    if (group === null) throw new Error('group missing')
    await w.output.deliver(group, {
      category: 'detections',
      body: 'x',
      format: 'text',
      priority: 3,
      deviceId: 77,
    })
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('member-not-owned'),
      expect.objectContaining({ tags: expect.objectContaining({ deviceId: 77 }) }),
    )
    // An administrator's group may hold anyone's notifier.
    const admins = await w.create(ADMIN, ['bob-phone', 'system-chat'])
    w.sent.length = 0
    expect(
      await w.provider.post({ groupId: admins.id, message: { body: 'x' }, caller: ADMIN }),
    ).toMatchObject({ sent: 2, skipped: 0 })
  })
})
