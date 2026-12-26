/**
 * External posting into a notifier group by magic code and with an image (planning#1259 S2.5):
 * the code is a keychain secret with a non-secret hash beside it, a rotation kills the old code,
 * the code never reaches a log line, and an image the artifact store refuses leaves no post.
 *
 * Disarm: let a signed-in caller's magicCode through -> the not-allowed case fails; compare the code
 * itself instead of the hash lookup, or skip the replace on rotate -> the rotated-code case fails;
 * log the code anywhere -> the logs case fails; deliver before the image import -> the image cases
 * (nothing delivered, no row) fail.
 */
import {
  type CapCaller,
  type GroupMessage,
  type NotificationKeepContentInput,
  GROUP_MAGIC_CODE_CALLER_ID,
  type IScopedLogger,
  type Notification,
  type NotificationTargetRef,
  type SendResult,
  type Target,
  makeInMemoryRecords,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { importFromUrl } from '../../artifacts/artifact-url-import.js'
import { GROUP_CAPS } from '../group-descriptor.js'
import { createGroupMagicCodeService, groupMagicCodeRecordKinds } from '../group-magic-code.js'
import { createGroupNotificationOutputProvider } from '../group-notification-output.js'
import { groupPostRecordKinds } from '../group-post-records.js'
import { GroupPostStore } from '../group-post-store.js'
import { createNotificationGroupsProvider, type GroupPostsDeps } from '../group-posts-provider.js'
import { NO_OWN_GROUPS } from './support/no-own-groups.js'
import { GroupSendLimiter } from '../group-send-limiter.js'
import type { GroupImageService } from '../group-image.js'
import { MemberLedger } from '../member-ledger.js'

const lines: string[] = []
const record =
  (level: string) =>
  (message: string, context?: unknown): void => {
    lines.push(`${level} ${message} ${JSON.stringify(context ?? {})}`)
  }
const logger: IScopedLogger = {
  debug: record('debug'),
  info: record('info'),
  warn: record('warn'),
  error: record('error'),
  child: () => logger,
  withTags: () => logger,
}

const ADMIN: CapCaller = { userId: 'root', isAdmin: true }
const HUB_ROUTE: CapCaller = { userId: GROUP_MAGIC_CODE_CALLER_ID, isAdmin: false }
const GROUP: Target = {
  id: 'grp-1',
  name: 'Ops',
  kind: 'group',
  addonId: 'core-notifier',
  enabled: true,
  config: { members: [{ targetId: 'phone-a' }] },
}
const OTHER: Target = { ...GROUP, id: 'grp-2', name: 'Other' }

const NO_IMAGES: GroupImageService = {
  requestUpload: async () => ({ ok: false, reason: 'no-image' }),
  importUrl: async () => ({ ok: false, reason: 'no-image' }),
  setImage: async () => ({ ok: false, reason: 'no-image' }),
  setCrop: async () => ({ ok: false, reason: 'no-image' }),
  clear: async () => ({ ok: true, image: null }),
  release: async () => undefined,
  reconcile: async () => undefined,
}

const ART_ID = 'art_aaaaaaaaaaaaaaaaaaaaaa'
const NETWORK_TOUCHED = new Error('the network was touched')

interface SetupOptions {
  readonly burst?: number
  readonly keepContent?: GroupPostsDeps['keepContent']
}

async function setup(options: SetupOptions = {}) {
  lines.length = 0
  const sent: Notification[] = []
  const delivered: { id: string; attachments: number }[] = []
  const groups = [GROUP, OTHER]
  const store = {
    list: async () => groups,
    getById: async (id: string) => groups.find((g) => g.id === id) ?? null,
  }
  const output = createGroupNotificationOutputProvider({
    store,
    listTargets: async () => ({
      targets: [
        {
          id: 'phone-a',
          name: 'phone-a',
          kind: 'dominevo-app',
          addonId: 'a',
          enabled: true,
          ownerUserId: 'ann',
        } satisfies NotificationTargetRef,
      ],
      unreadable: [],
    }),
    listMemberKinds: async () => [{ kind: 'dominevo-app', caps: { ...GROUP_CAPS } }],
    sendToMember: async (input): Promise<SendResult> => {
      sent.push(input.notification)
      delivered.push({
        id: input.targetId,
        attachments: input.notification.attachments?.length ?? 0,
      })
      return { success: true }
    },
    readAlarmState: async () => null,
    ledger: new MemberLedger({ now: () => 0 }),
    now: () => 0,
    logger,
  })
  const memory = makeInMemoryRecords('core-notifier', { now: () => 1_000 })
  await memory.records.declare(groupPostRecordKinds)
  await memory.records.declare(groupMagicCodeRecordKinds)
  const codes = createGroupMagicCodeService(memory.records, {
    groups: store,
    now: () => 1_000,
    logger,
  })
  const posts = GroupPostStore.of(memory.records)
  let n = 0
  const importUrl = vi.fn(async (input: { url: string }) => {
    // The REAL url judgement, with a network that fails the spec if it is ever reached.
    const out = await importFromUrl(input.url, {
      open: async () => {
        throw NETWORK_TOUCHED
      },
    })
    if (!out.ok) return out
    throw NETWORK_TOUCHED
  })
  const provider = createNotificationGroupsProvider({
    own: NO_OWN_GROUPS,
    ownerActive: async () => true,
    keepContent: options.keepContent ?? (async () => ({ ok: true })),
    moreWords: async () => ({
      text: 'and {{count}} more',
      closed: (left: number | null) => `plus ${left ?? 'some'}`,
    }),
    groups: store,
    deliver: output.deliver,
    posts,
    limiter: new GroupSendLimiter({ burst: options.burst ?? 50, refillMs: 60_000 }),
    senderLimiter: new GroupSendLimiter({ burst: 50, refillMs: 60_000 }),
    images: NO_IMAGES,
    codes,
    artifacts: { importUrl, setOwned: async () => ({ committed: [], deleted: 0, skipped: [] }) },
    now: () => 5_000,
    newId: () => `post-${++n}`,
    logger,
  })
  return { provider, delivered, importUrl, sent }
}

describe('magic code posting', () => {
  it('posts to the group the code names, recorded as a magic-code post', async () => {
    const { provider, delivered } = await setup()
    const { code } = await provider.rotateMagicCode({ groupId: 'grp-1', caller: ADMIN })
    const summary = await provider.post({
      magicCode: code,
      message: { body: 'hello' },
      caller: HUB_ROUTE,
    })
    expect(summary.sent).toBe(1)
    expect(delivered).toHaveLength(1)
    const history = await provider.history({ limit: 10, caller: ADMIN })
    expect(history.posts[0]).toMatchObject({ groupId: 'grp-1', via: 'magic-code' })
  })

  it('refuses a wrong code as bad-code and delivers nothing', async () => {
    const { provider, delivered } = await setup()
    await provider.rotateMagicCode({ groupId: 'grp-1', caller: ADMIN })
    await expect(
      provider.post({ magicCode: 'ngc_wrong', message: { body: 'x' }, caller: HUB_ROUTE }),
    ).rejects.toMatchObject({ i18nCode: 'notification-group.bad-code' })
    expect(delivered).toEqual([])
    expect((await provider.history({ limit: 10, caller: ADMIN })).posts).toEqual([])
  })

  it('refuses the old code once the code was rotated, and takes the new one', async () => {
    const { provider } = await setup()
    const first = await provider.rotateMagicCode({ groupId: 'grp-1', caller: ADMIN })
    const second = await provider.rotateMagicCode({ groupId: 'grp-1', caller: ADMIN })
    expect(second.code).not.toBe(first.code)
    await expect(
      provider.post({ magicCode: first.code, message: { body: 'x' }, caller: HUB_ROUTE }),
    ).rejects.toMatchObject({ i18nCode: 'notification-group.bad-code' })
    await expect(
      provider.post({ magicCode: second.code, message: { body: 'x' }, caller: HUB_ROUTE }),
    ).resolves.toMatchObject({ sent: 1 })
  })

  it('refuses a revoked code', async () => {
    const { provider } = await setup()
    const { code } = await provider.rotateMagicCode({ groupId: 'grp-1', caller: ADMIN })
    await provider.revokeMagicCode({ groupId: 'grp-1', caller: ADMIN })
    await expect(
      provider.post({ magicCode: code, message: { body: 'x' }, caller: HUB_ROUTE }),
    ).rejects.toMatchObject({ i18nCode: 'notification-group.bad-code' })
  })

  it('does not honour a magic code from a signed-in caller, even the right one', async () => {
    const { provider, delivered } = await setup()
    const { code } = await provider.rotateMagicCode({ groupId: 'grp-1', caller: ADMIN })
    await expect(
      provider.post({ magicCode: code, message: { body: 'x' }, caller: ADMIN }),
    ).rejects.toMatchObject({ i18nCode: 'notification-group.not-allowed' })
    expect(delivered).toEqual([])
  })

  it('reveals the code on demand to an administrator only, and null before one was issued', async () => {
    const { provider } = await setup()
    expect(await provider.revealMagicCode({ groupId: 'grp-1', caller: ADMIN })).toEqual({
      code: null,
    })
    const { code } = await provider.rotateMagicCode({ groupId: 'grp-1', caller: ADMIN })
    expect(await provider.revealMagicCode({ groupId: 'grp-1', caller: ADMIN })).toEqual({ code })
    await expect(
      provider.revealMagicCode({ groupId: 'grp-1', caller: { userId: 'ann', isAdmin: false } }),
    ).rejects.toMatchObject({ i18nCode: 'notification-group.not-allowed' })
  })

  it('never writes the code to a log line, issued, revealed, used, refused or revoked', async () => {
    const { provider } = await setup()
    const { code } = await provider.rotateMagicCode({ groupId: 'grp-1', caller: ADMIN })
    await provider.revealMagicCode({ groupId: 'grp-1', caller: ADMIN })
    await provider.post({ magicCode: code, message: { body: 'x' }, caller: HUB_ROUTE })
    await provider
      .post({ magicCode: `${code}x`, message: { body: 'x' }, caller: HUB_ROUTE })
      .catch(() => undefined)
    await provider
      .post({ magicCode: code, message: { body: 'x' }, caller: ADMIN })
      .catch(() => undefined)
    await provider.revokeMagicCode({ groupId: 'grp-1', caller: ADMIN })
    expect(lines.length).toBeGreaterThan(3)
    expect(lines.filter((line) => line.includes(code))).toEqual([])
    expect(lines.filter((line) => line.includes(code.slice(4)))).toEqual([])
  })

  it('is charged to the group, not to one shared sender, for the per-group limit', async () => {
    const { provider } = await setup({ burst: 1 })
    const a = await provider.rotateMagicCode({ groupId: 'grp-1', caller: ADMIN })
    const b = await provider.rotateMagicCode({ groupId: 'grp-2', caller: ADMIN })
    await provider.post({ magicCode: a.code, message: { body: '1' }, caller: HUB_ROUTE })
    await expect(
      provider.post({ magicCode: a.code, message: { body: '2' }, caller: HUB_ROUTE }),
    ).rejects.toMatchObject({ i18nCode: 'notification-group.rate-limited' })
    await expect(
      provider.post({ magicCode: b.code, message: { body: '3' }, caller: HUB_ROUTE }),
    ).resolves.toMatchObject({ sent: 1 })
  })
})

describe('a post image', () => {
  it.each([
    ['an http address', 'http://example.com/a.png'],
    ['a private address', 'https://192.168.1.20/a.png'],
    ['a loopback address', 'https://127.0.0.1/a.png'],
    ['an address with credentials', 'https://user:pw@example.com/a.png'],
  ])('refuses %s: nothing delivered, no history row, the network untouched', async (_, imageUrl) => {
    const { provider, delivered, importUrl } = await setup()
    await expect(
      provider.post({ groupId: 'grp-1', message: { body: 'x', imageUrl }, caller: ADMIN }),
    ).rejects.toMatchObject({ i18nCode: 'notification-group.image-refused' })
    expect(importUrl).toHaveBeenCalledTimes(1)
    expect(delivered).toEqual([])
    expect((await provider.history({ limit: 10, caller: ADMIN })).posts).toEqual([])
  })

  it('attaches the imported image once and records it on the post', async () => {
    // An artifact store that accepts: the image rides on the notification.
    const memory = makeInMemoryRecords('core-notifier', { now: () => 1_000 })
    await memory.records.declare(groupPostRecordKinds)
    await memory.records.declare(groupMagicCodeRecordKinds)
    const sent: number[] = []
    const accepting = createNotificationGroupsProvider({
      keepContent: async () => ({ ok: true }),
      moreWords: async () => ({
        text: 'and {{count}} more',
        closed: (left: number | null) => `plus ${left ?? 'some'}`,
      }),
      own: NO_OWN_GROUPS,
      ownerActive: async () => true,
      groups: {
        getById: async (id) => (id === 'grp-1' ? GROUP : null),
        list: async () => [GROUP],
      },
      deliver: async (_group, notification) => {
        sent.push(notification.attachments?.length ?? 0)
        return { groupId: 'grp-1', outcomes: [{ status: 'sent', targetId: 'phone-a' }], refs: [] }
      },
      posts: GroupPostStore.of(memory.records),
      limiter: new GroupSendLimiter({ burst: 5, refillMs: 60_000 }),
      senderLimiter: new GroupSendLimiter({ burst: 5, refillMs: 60_000 }),
      images: NO_IMAGES,
      codes: createGroupMagicCodeService(memory.records, {
        groups: { getById: async () => GROUP },
        now: () => 1,
        logger,
      }),
      artifacts: {
        importUrl: async () => ({
          ok: true,
          artifact: {
            id: ART_ID,
            owner: { addonId: 'core-notifier', kind: 'k', recordId: 'r' },
            mime: 'image/png',
            sizeBytes: 10,
            sha256: 'b'.repeat(64),
            read: { kind: 'signed-in' },
            state: 'staged',
            createdBy: 'root',
            createdAt: 1,
          },
        }),
        setOwned: async () => ({ committed: [ART_ID], deleted: 0, skipped: [] }),
      },
      now: () => 5_000,
      newId: () => 'post-x',
      logger,
    })
    await accepting.post({
      groupId: 'grp-1',
      message: { body: 'x', imageUrl: 'https://example.com/a.png' },
      caller: ADMIN,
    })
    expect(sent).toEqual([1])
    const history = await accepting.history({ limit: 5, caller: ADMIN })
    expect(history.posts[0]?.imageArtifactId).toBe(ART_ID)
  })
})

async function acceptingProvider(options: { deliverFails?: boolean } = {}) {
  const memory = makeInMemoryRecords('core-notifier', { now: () => 1_000 })
  await memory.records.declare(groupPostRecordKinds)
  await memory.records.declare(groupMagicCodeRecordKinds)
  const setOwnedCalls: { recordId: string; ids: readonly string[] }[] = []
  const provider = createNotificationGroupsProvider({
    keepContent: async () => ({ ok: true }),
    moreWords: async () => ({
      text: 'and {{count}} more',
      closed: (left: number | null) => `plus ${left ?? 'some'}`,
    }),
    own: NO_OWN_GROUPS,
    ownerActive: async () => true,
    groups: {
      getById: async (id) => (id === 'grp-1' ? GROUP : null),
      list: async () => [GROUP],
    },
    deliver: async () => {
      if (options.deliverFails === true) throw new Error('fan-out failed')
      return { groupId: 'grp-1', outcomes: [{ status: 'sent', targetId: 'phone-a' }], refs: [] }
    },
    posts: GroupPostStore.of(memory.records),
    limiter: new GroupSendLimiter({ burst: 5, refillMs: 60_000 }),
    senderLimiter: new GroupSendLimiter({ burst: 5, refillMs: 60_000 }),
    images: NO_IMAGES,
    codes: createGroupMagicCodeService(memory.records, {
      groups: { getById: async () => GROUP },
      now: () => 1,
      logger,
    }),
    artifacts: {
      importUrl: async () => ({
        ok: true,
        artifact: {
          id: ART_ID,
          owner: { addonId: 'core-notifier', kind: 'k', recordId: 'r' },
          mime: 'image/png',
          sizeBytes: 10,
          sha256: 'b'.repeat(64),
          read: { kind: 'signed-in' },
          state: 'staged',
          createdBy: 'root',
          createdAt: 1,
        },
      }),
      setOwned: async (input) => {
        setOwnedCalls.push({ recordId: input.owner.recordId, ids: input.ids })
        return { committed: [...input.ids], deleted: 0, skipped: [] }
      },
    },
    now: () => 5_000,
    newId: () => 'post-y',
    logger,
  })
  return { provider, setOwnedCalls }
}

describe('how a post arrived is derived, never claimed', () => {
  it('records a session admin as session even when the request says token', async () => {
    const { provider } = await acceptingProvider()
    // `via` is not an input any more: a stray field is ignored, and the caller decides.
    const forged = { groupId: 'grp-1', message: { body: 'x' }, caller: ADMIN, via: 'token' }
    await provider.post(forged)
    const history = await provider.history({ limit: 5, caller: ADMIN })
    expect(history.posts[0]?.via).toBe('session')
  })

  it('records a caller the hub route verified a token for as token', async () => {
    const { provider } = await acceptingProvider()
    await provider.post({
      groupId: 'grp-1',
      message: { body: 'x' },
      caller: { ...ADMIN, viaToken: true },
    })
    expect((await provider.history({ limit: 5, caller: ADMIN })).posts[0]?.via).toBe('token')
  })
})

describe('a post whose delivery throws after its image was kept', () => {
  it('releases the image so no orphan is left, and writes no row', async () => {
    const { provider, setOwnedCalls } = await acceptingProvider({ deliverFails: true })
    await expect(
      provider.post({
        groupId: 'grp-1',
        message: { body: 'x', imageUrl: 'https://example.com/a.png' },
        caller: ADMIN,
      }),
    ).rejects.toThrow('fan-out failed')
    expect(setOwnedCalls).toEqual([
      { recordId: 'post-y', ids: [ART_ID] },
      { recordId: 'post-y', ids: [] },
    ])
    expect((await provider.history({ limit: 5, caller: ADMIN })).posts).toEqual([])
  })
})

describe('blocks on a post (planning#1607)', () => {
  const blocks = [
    {
      kind: 'list' as const,
      sections: [{ title: 'Jobs', rows: [{ title: 'Nightly copy', value: 'done' }] }],
    },
  ]
  const post = (message: GroupMessage) => ({ groupId: 'grp-1', message, caller: ADMIN })

  it('are kept for each app member under the reference its push names', async () => {
    const kept: NotificationKeepContentInput[] = []
    const { provider, sent } = await setup({
      keepContent: async (input) => {
        kept.push(input)
        return { ok: true }
      },
    })
    await provider.post(post({ title: 'Backups', body: 'All done', blocks }))
    const ref = kept[0]?.refs[0]?.ref
    expect(ref).toMatch(/^dlv_/)
    expect(kept).toEqual([{ deliveryId: 'post-1', blocks, refs: [{ ref, ownerUserId: 'ann' }] }])
    expect(sent[0]).toMatchObject({
      body: 'All done',
      deliveryRef: ref,
      content: `content/${ref}`,
    })
  })

  it('are drawn on a post that opens a link too, and the link stays what a tap opens', async () => {
    const { provider, sent } = await setup()
    await provider.post(post({ body: 'x', blocks, clickUrl: 'https://example.org/run/1' }))
    expect(sent[0]?.content).toMatch(/^content\/dlv_/)
    expect(sent[0]?.open).toMatchObject({ url: 'https://example.org/run/1' })
  })

  it('are said as the body when the post wrote none, on the push and in the history', async () => {
    const { provider, sent } = await setup()
    await provider.post(post({ body: '', blocks }))
    expect(sent[0]?.body).toContain('Nightly copy')
    const history = await provider.history({ limit: 10, caller: ADMIN })
    expect(history.posts[0]?.body).toBe(sent[0]?.body)
  })

  it('go to every member as they were sent, and say who wrote the body (planning#1614)', async () => {
    const { provider, sent } = await setup()
    await provider.post(post({ body: '', blocks }))
    await provider.post(post({ body: 'All done', blocks }))
    const carried = { blocks, left: 0, more: 'and {{count}} more' }
    expect(sent[0]?.blocks).toEqual({ ...carried, body: 'said' })
    expect(sent[1]).toMatchObject({ body: 'All done', blocks: { ...carried, body: 'own' } })
  })

  it('say their first rows on a closed phone when the post wrote no body, never beside its own', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ title: `Copy ${i + 1}`, value: 'done' }))
    const five = [{ kind: 'list' as const, sections: [{ rows }] }]
    const { provider, sent } = await setup()
    await provider.post(post({ title: 'Backups', body: '', blocks: five }))
    await provider.post(post({ title: 'Backups', body: 'All done', blocks: five }))
    expect(sent[0]?.closed).toEqual({
      title: 'Backups · 5',
      body: 'Copy 1 done\nCopy 2 done\nCopy 3 done\nplus 2',
    })
    expect(sent[1]).not.toHaveProperty('closed')
  })

  it('keep the whole text on a closed phone when the drawing cuts a row', async () => {
    const reason = 'The copy stopped because the disk of the second node is full. '.repeat(4).trim()
    const rows = [{ title: 'Nightly copy', detail: reason }]
    const { provider, sent } = await setup()
    await provider.post(post({ body: '', blocks: [{ kind: 'list', sections: [{ rows }] }] }))
    expect(sent[0]?.content).toMatch(/^content\/dlv_/)
    expect(sent[0]?.body).toContain(reason)
    expect(sent[0]).not.toHaveProperty('closed')
  })

  it('of any length are said within the body for the history, and within its own limit for a member', async () => {
    const { provider, sent } = await setup()
    const rows = Array.from({ length: 1000 }, (_, i) => ({ title: `Copy ${i + 1}` }))
    await provider.post(post({ body: '', blocks: [{ kind: 'list', sections: [{ rows }] }] }))
    const kept = (await provider.history({ limit: 1, caller: ADMIN })).posts[0]?.body ?? ''
    const member = sent[0]?.body ?? ''
    for (const [text, max] of [
      [kept, 1000],
      [member, GROUP_CAPS.bodyMaxLen],
    ] as const) {
      expect(text.length).toBeLessThanOrEqual(max)
      const said = text.split('\n').filter((line) => line.startsWith('• ')).length
      expect(text.endsWith(`\nand ${1000 - said} more`)).toBe(true)
    }
    expect(member.length).toBeGreaterThan(kept.length)
  })

  it('never cost the message: not kept, thrown or absent, the push goes with its text', async () => {
    const refusing: GroupPostsDeps['keepContent'][] = [
      async () => ({ ok: false, reason: 'not-kept' }),
      async () => {
        throw new Error('no provider')
      },
    ]
    for (const keepContent of refusing) {
      const { provider, sent } = await setup({ keepContent })
      expect(await provider.post(post({ body: 'All done', blocks }))).toMatchObject({ sent: 1 })
      expect(sent[0]?.body).toBe('All done')
      expect(sent[0]?.content).toBeUndefined()
      expect(lines.some((line) => line.includes('goes without its drawing'))).toBe(true)
    }
  })

  it('are figures and steps too, by the same field', async () => {
    const { provider, sent } = await setup()
    const message: GroupMessage = JSON.parse(
      '{"body":"","blocks":[{"kind":"figures","figures":[{"value":"5","label":"people"}]},{"kind":"steps","steps":[{"time":"06:42","text":"Person"}]}]}',
    )
    await provider.post(post(message))
    expect(sent[0]?.body).toBe('\u2022 people: 5\n\n\u2022 06:42 Person')
    expect(sent[0]?.blocks?.blocks.map(({ kind }) => kind)).toEqual(['figures', 'steps'])
  })

  it('are refused by name when they do not hold: nothing goes out', async () => {
    const { provider, sent } = await setup()
    const unknown: GroupMessage = JSON.parse('{"body":"x","blocks":[{"kind":"hologram"}]}')
    await expect(provider.post(post(unknown))).rejects.toMatchObject({
      i18nCode: 'notification-group.blocks-refused',
      message: expect.stringContaining('unknown-block'),
    })
    expect(sent).toEqual([])
    expect((await provider.history({ limit: 10, caller: ADMIN })).posts).toEqual([])
  })
})
