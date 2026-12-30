/**
 * planning#1754: what the row names once a round between two is over. A promised file is replaced by
 * the finished one, a file that could not be made leaves the row when the row ends, and a member
 * reached on the last attempt has its entry.
 */
import { describe, expect, it, vi } from 'vitest'
import { NcOutbox } from '../outbox.js'
import { recordedSend } from '../round-record.js'
import {
  ANDROID,
  GIF,
  IPHONE,
  OLD_IPHONE,
  PROMISED,
  ring,
  STILL,
  scene,
  settle,
  silent,
} from './support/footage-scene.js'
import { chat, group, PHONE_NOW } from './support/phone-world.js'

const HOME = group('home', 'anna', [
  { targetId: ANDROID.id },
  { targetId: OLD_IPHONE.id },
  { targetId: 'chat-1' },
])
const TWO_CHATS = group('two', 'anna', [
  { targetId: ANDROID.id },
  { targetId: 'chat-1' },
  { targetId: 'chat-2' },
])
const neverLeft = { success: false, error: 'no route', neverLeft: true } as const

describe('a file that was promised, and the one that was made', () => {
  const still = { kind: 'still' as const, artifactId: STILL }
  const before = {
    ruleName: 'Rang',
    delivery: 'immediate' as const,
    priority: 4,
    media: 'best' as const,
    subject: {
      deviceId: 17,
      className: 'doorbell',
      zones: [],
      timestamp: PHONE_NOW,
    },
    toldMembers: [ANDROID.id],
    artifactIds: [STILL, PROMISED],
    attachments: [still, { kind: 'gif' as const, artifactId: PROMISED }],
    promisedArtifactId: PROMISED,
  }

  it('the finished GIF takes the place of the promised one', () => {
    const patch = recordedSend(before, {
      artifactIds: ['copy', GIF],
      attachments: [
        { kind: 'still', artifactId: 'copy' },
        { kind: 'gif', artifactId: GIF },
      ],
    })
    expect(patch.artifactIds).toEqual([STILL, GIF])
    expect(patch.attachments).toEqual([still, { kind: 'gif', artifactId: GIF }])
    expect(patch.withdrawnArtifactId).toBe(PROMISED)
  })

  it('a promised file that was filled stays', () => {
    const patch = recordedSend(before, {
      artifactIds: [PROMISED],
      attachments: [{ kind: 'gif', artifactId: PROMISED }],
    })
    expect(patch.artifactIds).toEqual([STILL, PROMISED])
    expect(patch.withdrawnArtifactId).toBeUndefined()
  })

  it('a restart in between: the row names the GIF that was made, not the promised id', async () => {
    const s = scene([ANDROID, OLD_IPHONE, chat('chat-1'), HOME])
    await s.outbox.enqueue([ring(HOME.id)])
    void s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.row()).toHaveProperty('payload.memberRetry'))

    const after = scene([ANDROID, OLD_IPHONE, chat('chat-1'), HOME])
    after.finish(true)
    const restarted = new NcOutbox({
      records: s.records.records,
      logger: silent,
      deliver: (entry) => after.world.dispatcher.deliver(entry),
      now: () => PHONE_NOW,
    })
    await restarted.load()
    await restarted.drainOnce()
    expect(s.row()).toMatchObject({
      status: 'sent',
      payload: {
        artifactIds: [STILL, GIF],
        attachments: [
          { kind: 'still', artifactId: STILL },
          { kind: 'gif', artifactId: GIF },
        ],
        withdrawnArtifactId: PROMISED,
      },
    })
    s.finish(false)
  })
})

describe('a GIF that could not be made, while the row is still waiting', () => {
  it('leaves the row when a later attempt ends it', async () => {
    let refusals = 0
    const s = scene([ANDROID, chat('chat-1'), chat('chat-2'), TWO_CHATS], {
      refuseMember: (id) => {
        if (id !== 'chat-1' || refusals > 0) return undefined
        refusals += 1
        return neverLeft
      },
    })
    await s.outbox.enqueue([ring(TWO_CHATS.id)])
    const draining = s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.row()).toHaveProperty('payload.memberRetry'))
    s.finish(false)
    await draining
    await settle()
    expect(s.row()).toMatchObject({ status: 'pending', attempts: 1 })
    s.later(3_600_000)
    await s.outbox.drainOnce()
    await settle()
    expect(s.row()).toMatchObject({
      status: 'sent',
      payload: { artifactIds: [STILL], withdrawnArtifactId: PROMISED },
    })
    expect(s.told.at(-1)?.payload.artifactIds).toEqual([STILL])
  })

  it('leaves the row when its rule is discarded while it waits', async () => {
    const s = scene([ANDROID, chat('chat-1'), chat('chat-2'), TWO_CHATS], {
      refuseMember: (id) => (id === 'chat-1' ? neverLeft : undefined),
    })
    await s.outbox.enqueue([ring(TWO_CHATS.id)])
    const draining = s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.row()).toHaveProperty('payload.memberRetry'))
    s.finish(false)
    await draining
    await settle()
    await s.outbox.cancelRule('rule-1')
    await settle()
    expect(s.row()).toMatchObject({
      status: 'sent',
      payload: { artifactIds: [STILL], withdrawnArtifactId: PROMISED },
    })
    expect(s.told.at(-1)?.payload.artifactIds).toEqual([STILL])
  })

  it('a partial failure of a later round still hands the files being made to the outbox', async () => {
    const both = group('both', 'anna', [{ targetId: ANDROID.id }, { targetId: IPHONE.id }])
    const s = scene([ANDROID, IPHONE, both], {
      refuseMember: (id) => (id === ANDROID.id ? neverLeft : undefined),
    })
    await s.outbox.enqueue([ring(both.id)])
    const [first] = s.outbox.pendingEntries()
    if (first === undefined) throw new Error('no row')
    s.finish(false)
    const result = await s.world.dispatcher.deliver({
      ...first,
      payload: {
        ...first.payload,
        toldMembers: [IPHONE.id],
        memberRetry: { members: [ANDROID.id], reached: true, clean: true },
      },
    })
    expect(result).toMatchObject({ ok: false })
    expect(result).toHaveProperty('late')
  })
})

describe('a member reached on the last attempt', () => {
  it('has its entry, though the row ends with another member unreached', async () => {
    let refusals = 0
    const s = scene([ANDROID, chat('chat-1'), chat('chat-2'), TWO_CHATS], {
      maxAttempts: 2,
      refuseMember: (id) => {
        if (id === 'chat-2') return neverLeft
        if (id !== 'chat-1' || refusals > 0) return undefined
        refusals += 1
        return neverLeft
      },
    })
    s.finish(true)
    await s.outbox.enqueue([ring(TWO_CHATS.id)])
    await s.outbox.drainOnce()
    s.later(3_600_000)
    await s.outbox.drainOnce()
    expect(s.row()).toMatchObject({
      status: 'sent',
      payload: { toldMembers: [ANDROID.id, 'chat-1'] },
    })
  })
})
