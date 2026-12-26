/**
 * An external post to a group (planning#1259 S2.3b): the gate, both limits, the fan-out to the
 * members through the group's own delivery, and the history.
 *
 * Disarm: drop the `isAdmin` gate -> the not-allowed case fails; drop the limiter admit -> the
 * rate-limited cases fail; deliver to nobody -> the fan-out case fails; skip `posts.put` -> the
 * history case fails.
 */
import {
  NotificationGroupPostInputSchema,
  type CapCaller,
  type Notification,
  type IScopedLogger,
  type NotificationTargetRef,
  type SendResult,
  type Target,
  makeInMemoryRecords,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { GROUP_CAPS } from '../group-descriptor.js'
import { createGroupNotificationOutputProvider } from '../group-notification-output.js'
import { groupPostRecordKinds } from '../group-post-records.js'
import { GroupPostStore } from '../group-post-store.js'
import { createNotificationGroupsProvider } from '../group-posts-provider.js'
import { NO_OWN_GROUPS } from './support/no-own-groups.js'
import { GroupSendLimiter } from '../group-send-limiter.js'
import type { GroupImageService } from '../group-image.js'

const NO_IMAGES: GroupImageService = {
  requestUpload: async () => ({ ok: false, reason: 'no-image' }),
  importUrl: async () => ({ ok: false, reason: 'no-image' }),
  setImage: async () => ({ ok: false, reason: 'no-image' }),
  setCrop: async () => ({ ok: false, reason: 'no-image' }),
  clear: async () => ({ ok: true, image: null }),
  release: async () => undefined,
  reconcile: async () => undefined,
}
import { MemberLedger } from '../member-ledger.js'
import type { GroupMagicCodeService } from '../group-magic-code.js'

const NO_CODES: GroupMagicCodeService = {
  rotate: async () => ({ code: 'x' }),
  reveal: async () => ({ code: null }),
  revoke: async () => ({ revoked: false }),
  resolve: async () => null,
  issued: async () => new Set(),
  release: async () => undefined,
}
const NO_ARTIFACTS = {
  importUrl: async () => ({ ok: false as const, reason: 'url-invalid' as const }),
  setOwned: async () => ({ committed: [], deleted: 0, skipped: [] }),
}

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
const PERSON: CapCaller = { userId: 'ann', isAdmin: false }

const GROUP: Target = {
  id: 'grp-1',
  name: 'Ops',
  kind: 'group',
  addonId: 'core-notifier',
  enabled: true,
  config: { members: [{ targetId: 'phone-a' }, { targetId: 'chat' }] },
}

function ref(id: string, kind: string): NotificationTargetRef {
  return { id, name: id, kind, addonId: `addon-${kind}`, enabled: true }
}

async function setup(
  options: {
    burst?: number
    senderBurst?: number
    groups?: Target[]
    members?: NotificationTargetRef[]
    failing?: ReadonlySet<string>
    onSend?: (targetId: string) => Promise<void>
    crashAfterKeep?: boolean
  } = {},
) {
  const sent: string[] = []
  const notified = new Map<string, Notification>()
  const known = options.groups ?? [GROUP]
  const store = {
    list: async () => known,
    getById: async (id: string) => known.find((g) => g.id === id) ?? null,
  }
  const group = createGroupNotificationOutputProvider({
    store,
    listTargets: async () => ({
      targets: options.members ?? [
        { ...ref('phone-a', 'dominevo-app'), ownerUserId: 'ann' },
        ref('chat', 'zentik'),
      ],
      unreadable: [],
    }),
    listMemberKinds: async () => [
      { kind: 'dominevo-app', caps: { ...GROUP_CAPS } },
      { kind: 'zentik', caps: { ...GROUP_CAPS } },
    ],
    sendToMember: async (input): Promise<SendResult> => {
      sent.push(input.targetId)
      notified.set(input.targetId, input.notification)
      await options.onSend?.(input.targetId)
      return options.failing?.has(input.targetId) === true
        ? { success: false, error: 'boom' }
        : { success: true }
    },
    readAlarmState: async () => null,
    ledger: new MemberLedger({ now: () => 0 }),
    now: () => 0,
    logger,
  })
  const memory = makeInMemoryRecords('core-notifier', { now: () => 1_000 })
  await memory.records.declare(groupPostRecordKinds)
  const posts = GroupPostStore.of(memory.records)
  let n = 0
  const provider = createNotificationGroupsProvider({
    keepContent: async () => ({ ok: true }),
    moreWords: async () => ({
      text: (left: number) => `and ${left} more`,
      closed: (left: number | null) => `plus ${left ?? 'some'}`,
    }),
    own: NO_OWN_GROUPS,
    ownerActive: async () => true,
    groups: store,
    deliver:
      options.crashAfterKeep === true
        ? async (_group, _notification, _isTest, _deadlineAt, deliverOptions) => {
            await deliverOptions?.beforePush?.([
              { targetId: 'phone-a', ref: 'dlv_crash', ownerUserId: 'ann' },
            ])
            throw new Error('crash')
          }
        : group.deliver,
    posts,
    limiter: new GroupSendLimiter({ burst: options.burst ?? 5, refillMs: 60_000 }),
    senderLimiter: new GroupSendLimiter({ burst: options.senderBurst ?? 50, refillMs: 60_000 }),
    images: NO_IMAGES,
    codes: NO_CODES,
    artifacts: NO_ARTIFACTS,
    now: () => 5_000,
    newId: () => `post-${++n}`,
    logger,
  })
  return { provider, sent, notified, posts }
}

describe('notification-groups.post', () => {
  it('fans a post out to every member of the group and counts them', async () => {
    const { provider, sent } = await setup()
    const summary = await provider.post({
      groupId: 'grp-1',
      message: { body: 'deploy done' },
      caller: ADMIN,
    })
    expect(sent).toEqual(['phone-a', 'chat'])
    expect(summary).toEqual({ sent: 2, failed: 0, skipped: 0, pending: 0 })
  })

  it('refuses a post to an unknown group, typed not-found, and delivers nothing', async () => {
    const { provider, sent } = await setup()
    await expect(
      provider.post({ groupId: 'nope', message: { body: 'x' }, caller: ADMIN }),
    ).rejects.toMatchObject({ message: expect.stringContaining('Group not found') })
    expect(sent).toEqual([])
  })

  it('refuses a post to a disabled group the same way', async () => {
    const { provider } = await setup({ groups: [{ ...GROUP, enabled: false }] })
    await expect(
      provider.post({ groupId: 'grp-1', message: { body: 'x' }, caller: ADMIN }),
    ).rejects.toMatchObject({ message: expect.stringContaining('Group not found') })
  })

  it('refuses a caller who is not an administrator, typed not-allowed, and delivers nothing', async () => {
    const { provider, sent } = await setup()
    await expect(
      provider.post({ groupId: 'grp-1', message: { body: 'x' }, caller: PERSON }),
    ).rejects.toMatchObject({ message: expect.stringContaining('administrator') })
    expect(sent).toEqual([])
    expect((await provider.history({ limit: 10, caller: ADMIN })).posts).toEqual([])
  })

  it('takes an https click link only', () => {
    const parse = (clickUrl: string) =>
      NotificationGroupPostInputSchema.safeParse({
        groupId: 'grp-1',
        message: { body: 'x', clickUrl },
      }).success
    expect(parse('https://example.com/run/1')).toBe(true)
    expect(parse('http://example.com/run/1')).toBe(false)
    expect(parse('javascript:alert(1)')).toBe(false)
  })

  it('refuses over the per-group limit, typed rate-limited, and sends no more', async () => {
    const { provider, sent } = await setup({ burst: 2 })
    await provider.post({ groupId: 'grp-1', message: { body: '1' }, caller: ADMIN })
    await provider.post({ groupId: 'grp-1', message: { body: '2' }, caller: ADMIN })
    await expect(
      provider.post({ groupId: 'grp-1', message: { body: '3' }, caller: ADMIN }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('Too many requests'),
      i18nParams: { retryAfter: 60 },
    })
    expect(sent).toHaveLength(4)
    // A refused post leaves no row: only the two that went out are in the history.
    expect((await provider.history({ limit: 10, caller: ADMIN })).posts).toHaveLength(2)
  })

  it('refuses over the per-sender limit across groups', async () => {
    const other: Target = { ...GROUP, id: 'grp-2' }
    const { provider } = await setup({ senderBurst: 1, groups: [GROUP, other] })
    await provider.post({ groupId: 'grp-1', message: { body: '1' }, caller: ADMIN })
    await expect(
      provider.post({ groupId: 'grp-2', message: { body: '2' }, caller: ADMIN }),
    ).rejects.toMatchObject({ message: expect.stringContaining('Too many requests') })
  })
})

describe('a post opens in the Notifications app', () => {
  it('the post record keeps the reference its push carried, for the app member that took it only', async () => {
    const { provider, notified } = await setup()
    await provider.post({ groupId: 'grp-1', message: { body: 'deploy done' }, caller: ADMIN })
    const [post] = (await provider.history({ limit: 10, caller: ADMIN })).posts
    const phone = post?.members.find((member) => member.targetId === 'phone-a')
    const chat = post?.members.find((member) => member.targetId === 'chat')
    expect(phone?.ref).toMatch(/^dlv_[\w-]{22}$/)
    expect(notified.get('phone-a')?.open).toMatchObject({ target: `delivery:${phone?.ref}` })
    expect(chat?.ref).toBeUndefined()
    expect(notified.get('chat')?.open).toBeUndefined()
  })

  it('the references are saved BEFORE the first push, outcome not yet known', async () => {
    const seen: (readonly string[])[] = []
    const holder: { posts?: GroupPostStore } = {}
    const { provider, posts } = await setup({
      onSend: async (targetId) => {
        if (targetId !== 'phone-a' || holder.posts === undefined) return
        const [stored] = await holder.posts.read({ limit: 10 })
        seen.push((stored?.members ?? []).map((m) => `${m.status}:${m.ref ?? ''}`))
      },
    })
    holder.posts = posts
    await provider.post({ groupId: 'grp-1', message: { body: 'x' }, caller: ADMIN })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.[0]).toMatch(/^pending:dlv_/)
  })

  it('when the save fails the push goes out WITHOUT open and a warning says so', async () => {
    warn.mockClear()
    const { provider, notified, posts } = await setup()
    vi.spyOn(posts, 'put').mockRejectedValue(new Error('disk full'))
    await provider.post({ groupId: 'grp-1', message: { body: 'x' }, caller: ADMIN })
    expect(notified.get('phone-a')?.open).toBeUndefined()
    expect(warn).toHaveBeenCalled()
  })

  it('a member whose send failed after the hand-off keeps its reference on the post', async () => {
    const { provider } = await setup({ failing: new Set(['phone-a']) })
    await provider.post({ groupId: 'grp-1', message: { body: 'x' }, caller: ADMIN })
    const [post] = (await provider.history({ limit: 10, caller: ADMIN })).posts
    const phone = post?.members.find((m) => m.targetId === 'phone-a')
    expect(phone?.status).toBe('failed')
    expect(phone?.ref).toMatch(/^dlv_/)
  })

  it('a member refused before the hand-off has no reference on the post', async () => {
    const { provider } = await setup({
      members: [
        { ...ref('phone-a', 'dominevo-app'), ownerUserId: 'ann', enabled: false },
        ref('chat', 'zentik'),
      ],
    })
    await provider.post({ groupId: 'grp-1', message: { body: 'x' }, caller: ADMIN })
    const [post] = (await provider.history({ limit: 10, caller: ADMIN })).posts
    expect(post?.members.find((m) => m.targetId === 'phone-a')?.ref).toBeUndefined()
  })

  it('a delivery that throws removes the provisional post', async () => {
    const { provider, posts } = await setup({ crashAfterKeep: true })
    await provider
      .post({ groupId: 'grp-1', message: { body: 'x' }, caller: ADMIN })
      .catch(() => undefined)
    expect(await posts.read({ limit: 10 })).toEqual([])
  })
})

describe('notification-groups.history and presets', () => {
  it('returns the post with every member outcome, newest first, filtered by group', async () => {
    const { provider } = await setup()
    await provider.post({
      groupId: 'grp-1',
      message: { title: 'CI', body: 'green', priority: 4 },
      caller: ADMIN,
    })
    const all = await provider.history({ limit: 10, caller: ADMIN })
    expect(all.posts).toEqual([
      {
        id: 'post-1',
        groupId: 'grp-1',
        groupName: 'Ops',
        senderUserId: 'root',
        title: 'CI',
        body: 'green',
        priority: 4,
        createdAt: 5_000,
        members: [
          { targetId: 'phone-a', status: 'sent', ref: expect.stringMatching(/^dlv_/) },
          { targetId: 'chat', status: 'sent' },
        ],
        via: 'session',
      },
    ])
    expect((await provider.history({ groupId: 'other', limit: 10, caller: ADMIN })).posts).toEqual(
      [],
    )
  })

  it('shows a person who owns nothing an empty history, and the posts of an administrator group never', async () => {
    const { provider } = await setup()
    await provider.post({ groupId: 'grp-1', message: { body: 'x' }, caller: ADMIN })
    expect((await provider.history({ limit: 10, caller: PERSON })).posts).toEqual([])
    await expect(
      provider.history({ limit: 10, groupId: 'grp-1', caller: PERSON }),
    ).rejects.toMatchObject({ message: expect.stringContaining('owner') })
  })

  it('serves the catalogue as links, never bytes', async () => {
    const { provider } = await setup()
    const { presets } = await provider.presets({})
    expect(presets.length).toBeGreaterThan(10)
    for (const preset of presets) {
      expect(
        Object.keys(preset).every((k) =>
          ['color', 'family', 'glyph', 'id', 'name', 'imageUrl'].includes(k),
        ),
      ).toBe(true)
    }
    expect(new Set(presets.map((p) => p.id)).size).toBe(presets.length)
  })
})
