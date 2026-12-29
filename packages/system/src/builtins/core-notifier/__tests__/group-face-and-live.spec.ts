/**
 * A group's face and per-member live view (planning#1259).
 *
 * Disarm: drop `notificationForMember` and the app member gets no face and no member grant, and
 * `memberAttachments` leaks to the member; drop the `senderFace` check and the chat member gets a face.
 */
import type {
  IScopedLogger,
  Notification,
  NotificationTargetRef,
  SendResult,
  Target,
  TargetKindCaps,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { GROUP_CAPS } from '../group-descriptor.js'
import { createGroupNotificationOutputProvider } from '../group-notification-output.js'
import { MemberLedger } from '../member-ledger.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

const APP_CAPS: TargetKindCaps = { ...GROUP_CAPS, senderFace: true }
const CHAT_CAPS: TargetKindCaps = {
  ...GROUP_CAPS,
  attachments: { mediaTypes: ['image'], mode: 'url', max: 5 },
}

const NOTIFICATION: Notification = {
  title: 'Door',
  body: 'Papa is back',
  format: 'text',
  priority: 3,
  eventId: 'evt-1',
  attachments: [{ mediaType: 'image', url: '/a.jpg' }],
  memberAttachments: {
    'phone-a': [{ mediaType: 'live-grant', url: 'https://hub/grant-a' }],
    'phone-b': [{ mediaType: 'live-grant', url: 'https://hub/grant-b' }],
  },
}

function ref(id: string, kind: string): NotificationTargetRef {
  return { id, name: id, kind, addonId: `addon-${kind}`, enabled: true }
}

const famiglia: Target = {
  id: '238084fd-c2ea-4281-9690-0356efc0c40f',
  name: 'Famiglia',
  kind: 'group',
  addonId: 'core-notifier',
  enabled: true,
  config: {
    glyph: 'home',
    color: '#10B981',
    members: [{ targetId: 'phone-a' }, { targetId: 'phone-b' }, { targetId: 'chat' }],
  },
}

async function run(
  config: Target['config'] = famiglia.config,
  options: {
    readonly kindsUnreadable?: boolean
    readonly log?: IScopedLogger
    readonly notification?: Notification
  } = {},
) {
  const sent: { targetId: string; notification: Notification }[] = []
  const group: Target = { ...famiglia, config }
  const { provider } = createGroupNotificationOutputProvider({
    store: { list: async () => [group], getById: async () => group },
    listTargets: async () => ({
      targets: [
        ref('phone-a', 'dominevo-app'),
        ref('phone-b', 'dominevo-app'),
        ref('chat', 'zentik'),
      ],
      unreadable: [],
    }),
    listMemberKinds: async () => {
      if (options.kindsUnreadable === true) throw new Error('catalogue unreadable')
      return [
        { kind: 'dominevo-app', caps: APP_CAPS },
        { kind: 'zentik', caps: CHAT_CAPS },
      ]
    },
    sendToMember: async (input): Promise<SendResult> => {
      sent.push({ targetId: input.targetId, notification: input.notification })
      return { success: true }
    },
    readAlarmState: async () => null,
    ledger: new MemberLedger({ now: () => 0 }),
    now: () => 0,
    logger: options.log ?? logger,
  })
  await provider.send({ targetId: group.id, notification: options.notification ?? NOTIFICATION })
  return sent
}

describe('group face and member live view', () => {
  it('puts the group id, name, glyph and colour on an app member, and none on a member that shows no face', async () => {
    const sent = await run()
    const app = sent.find((s) => s.targetId === 'phone-a')?.notification
    expect(app?.face).toEqual({
      id: famiglia.id,
      name: 'Famiglia',
      glyph: 'home',
      color: '#10B981',
    })
    expect(sent.find((s) => s.targetId === 'chat')?.notification.face).toBeUndefined()
  })

  it('sends no face when the group chose no icon and no image, a colour alone included', async () => {
    for (const config of [
      { members: famiglia.config['members'] },
      { color: '#10B981', members: famiglia.config['members'] },
    ]) {
      const sent = await run(config)
      expect(sent.length).toBe(3)
      for (const s of sent) expect(s.notification).not.toHaveProperty('face')
    }
  })

  it('an app member still wears the face when the kind catalogue could not be read (planning#1442)', async () => {
    const sent = await run(
      {
        image: {
          artifactId: `art_${'a'.repeat(22)}`,
          original: { artifactId: `art_${'b'.repeat(22)}`, crop: { x: 0, y: 0, size: 1 } },
        },
        members: famiglia.config['members'],
      },
      { kindsUnreadable: true },
    )
    expect(sent.find((s) => s.targetId === 'phone-a')?.notification.face?.image).toEqual({
      artifactId: `art_${'a'.repeat(22)}`,
    })
    // a kind that is not known to show a face never gets one on a guess
    expect(sent.find((s) => s.targetId === 'chat')?.notification.face).toBeUndefined()
  })

  it('names why a member goes without the face of a group that has a look (planning#1442)', async () => {
    const lines: { message: string; tags: unknown; meta: unknown }[] = []
    const log: IScopedLogger = {
      ...logger,
      info: (message, extra) => void lines.push({ message, tags: extra?.tags, meta: extra?.meta }),
    }
    await run(famiglia.config, { log })
    const line = lines.find((l) => l.message === 'group member goes without the group face')
    expect(line?.meta).toMatchObject({
      groupId: famiglia.id,
      targetId: 'chat',
      reason: 'kind-has-no-sender-face',
    })
    expect(
      lines.filter((l) => l.message === 'group member goes without the group face'),
    ).toHaveLength(1)
  })

  it('keeps the default colour when the group chose an icon but no colour', async () => {
    const sent = await run({ glyph: 'home', members: famiglia.config['members'] })
    expect(sent[0]?.notification.face).toEqual({
      id: famiglia.id,
      name: 'Famiglia',
      glyph: 'home',
      color: '#3B82F6',
    })
  })

  it('hands each member only its own grant, and never forwards the map', async () => {
    const sent = await run()
    const live = (id: string): string[] =>
      (sent.find((s) => s.targetId === id)?.notification.attachments ?? [])
        .filter((a) => a.mediaType === 'live-grant')
        .map((a) => a.url ?? '')
    expect(live('phone-a')).toEqual(['https://hub/grant-a'])
    expect(live('phone-b')).toEqual(['https://hub/grant-b'])
    expect(live('chat')).toEqual([])
    for (const s of sent) expect(s.notification.memberAttachments).toBeUndefined()
  })

  it.each([
    'review',
    'reviewCount',
  ] as const)('the %s path reaches only a member the hub registered a delivery for, the one with its own list (planning#1499, planning#1650)', async (field) => {
    const { 'phone-b': _b, ...onlyA } = NOTIFICATION.memberAttachments ?? {}
    const sent = await run(famiglia.config, {
      notification: { ...NOTIFICATION, [field]: 'review/dlv_x', memberAttachments: onlyA },
    })
    const review = (id: string): string | undefined =>
      sent.find((s) => s.targetId === id)?.notification[field]
    expect(review('phone-a')).toBe('review/dlv_x')
    expect(review('phone-b')).toBeUndefined()
    expect(review('chat')).toBeUndefined()
  })

  it('a member that is no app keeps its own list and gets no review or content path (planning#1499)', async () => {
    const still = [{ mediaType: 'image' as const, url: '/debug.jpg' }]
    for (const kindsUnreadable of [false, true]) {
      const sent = await run(famiglia.config, {
        kindsUnreadable,
        notification: {
          ...NOTIFICATION,
          review: 'review/dlv_x',
          reviewCount: 'review/dlv_x',
          content: 'content/dlv_x',
          memberAttachments: { ...NOTIFICATION.memberAttachments, chat: still },
        },
      })
      const chat = sent.find((s) => s.targetId === 'chat')?.notification
      expect(chat?.attachments).toEqual(still)
      expect(chat).not.toHaveProperty('review')
      expect(chat).not.toHaveProperty('reviewCount')
      expect(chat).not.toHaveProperty('content')
      expect(sent.find((s) => s.targetId === 'phone-a')?.notification.review).toBe('review/dlv_x')
    }
  })

  it('what it opens on reaches only a member the hub registered a delivery for (planning#1715)', async () => {
    const { 'phone-b': _b, ...onlyA } = NOTIFICATION.memberAttachments ?? {}
    const still = [{ mediaType: 'image' as const, url: '/debug.jpg' }]
    const sent = await run(famiglia.config, {
      notification: {
        ...NOTIFICATION,
        opensOn: 'live',
        memberAttachments: { ...onlyA, chat: still },
      },
    })
    const of = (id: string) => sent.find((s) => s.targetId === id)?.notification
    expect(of('phone-a')?.opensOn).toBe('live')
    expect(of('phone-b')).not.toHaveProperty('opensOn')
    expect(of('chat')).not.toHaveProperty('opensOn')
  })

  it('a clip to open on reaches only a phone that was given one', async () => {
    const clip = [{ mediaType: 'video' as const, url: '/clip.mp4' }]
    const sent = await run(famiglia.config, {
      notification: {
        ...NOTIFICATION,
        opensOn: 'clip',
        memberAttachments: { ...NOTIFICATION.memberAttachments, 'phone-b': clip },
      },
    })
    const of = (id: string) => sent.find((s) => s.targetId === id)?.notification
    expect(of('phone-a')).not.toHaveProperty('opensOn')
    expect(of('phone-b')?.opensOn).toBe('clip')
  })

  it('names why a member goes without what the notification opens on (planning#1715)', async () => {
    const lines: { message: string; tags: unknown; meta: unknown }[] = []
    const log: IScopedLogger = {
      ...logger,
      info: (message, extra) => void lines.push({ message, tags: extra?.tags, meta: extra?.meta }),
    }
    const { 'phone-b': _b, ...onlyA } = NOTIFICATION.memberAttachments ?? {}
    const missed = async (notification: Notification) => {
      lines.length = 0
      await run(famiglia.config, { log, notification: { ...notification, deviceId: 101 } })
      return lines.filter((l) => l.message === 'group member goes without what it opens on')
    }
    const clip = await missed({ ...NOTIFICATION, opensOn: 'clip', memberAttachments: onlyA })
    expect(clip.map((l) => l.meta)).toEqual([
      expect.objectContaining({ targetId: 'phone-a', opensOnDropped: 'clip', reason: 'no-clip' }),
      expect.objectContaining({ targetId: 'phone-b', reason: 'no-registered-delivery' }),
      expect.objectContaining({ targetId: 'chat', reason: 'kind-has-no-opened-view' }),
    ])
    expect(clip[0]?.tags).toMatchObject({ groupId: famiglia.id, deviceId: 101 })
    const live = await missed({ ...NOTIFICATION, opensOn: 'live' })
    expect(live.map((l) => l.meta)).toEqual([expect.objectContaining({ targetId: 'chat' })])
    expect(await missed(NOTIFICATION)).toEqual([])
  })

  it('the content path reaches only a member the hub registered a delivery for (planning#1502)', async () => {
    const { 'phone-b': _b, ...onlyA } = NOTIFICATION.memberAttachments ?? {}
    const sent = await run(famiglia.config, {
      notification: { ...NOTIFICATION, content: 'content/dlv_x', memberAttachments: onlyA },
    })
    const content = (id: string): string | undefined =>
      sent.find((s) => s.targetId === id)?.notification.content
    expect(content('phone-a')).toBe('content/dlv_x')
    expect(content('phone-b')).toBeUndefined()
    expect(content('chat')).toBeUndefined()
  })

  it("an app member's own list REPLACES the group's attachments; a member without one keeps them", async () => {
    const sent = await run()
    const urls = (id: string): string[] =>
      (sent.find((s) => s.targetId === id)?.notification.attachments ?? []).map((a) => a.url ?? '')
    // phone-a / phone-b carry their own list (grant only): the group's image is not appended to it.
    expect(urls('phone-a')).toEqual(['https://hub/grant-a'])
    expect(urls('chat')).toEqual(['/a.jpg'])
  })
})

describe('the text of a member that draws no content (planning#1627)', () => {
  const notification: Notification = {
    ...NOTIFICATION,
    body: 'The door opened',
    content: 'content/dlv_1',
    undrawnBody: 'The door opened\n\nDebug data',
    memberAttachments: { 'phone-a': [{ mediaType: 'image', url: 'n/dlv_1/still' }] },
  }

  it('is the longer one, and the app that draws the content gets the plain one', async () => {
    const sent = await run(famiglia.config, { notification })
    expect(sent.map((s) => [s.targetId, s.notification.body])).toEqual([
      ['phone-a', 'The door opened'],
      // No delivery registered for this one: it opens no content.
      ['phone-b', 'The door opened\n\nDebug data'],
      ['chat', 'The door opened\n\nDebug data'],
    ])
    for (const s of sent) expect(s.notification).not.toHaveProperty('undrawnBody')
  })

  it('is for the app too when there is no content to draw', async () => {
    const { content: _none, ...plain } = notification
    const sent = await run(famiglia.config, { notification: plain })
    expect(new Set(sent.map((s) => s.notification.body))).toEqual(
      new Set(['The door opened\n\nDebug data']),
    )
  })
})
