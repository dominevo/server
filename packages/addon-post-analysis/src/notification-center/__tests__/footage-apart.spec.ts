/**
 * planning#1754: a doorbell is told at once although its GIF is still being made. The real outbox,
 * dispatcher, group fan-out, app notifier and push builder; the footage is made when a spec says so.
 *
 * Disarm: `planFootage` answering null -> every phone waits. `continues` ignored by the outbox -> the
 * members that waited are lost or sent to late, and the row burns an attempt.
 */
import type { InMemoryRecords, Target } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import type { NcArtifactMaking, NcArtifactPublishMeta } from '../artifact-index.js'
import type { NcEventMedia, NcEventMediaRequest } from '../dispatcher.js'
import {
  NcOutbox,
  type NcOutboxEnqueueInput,
  type NcOutboxEntry,
  type NcOutboxPayload,
} from '../outbox.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'
import {
  chat,
  group,
  makePhoneWorld,
  phone,
  PHONE_NOW,
  type PhoneWorld,
  type PhoneWorldOptions,
} from './support/phone-world.js'

const CAMERA = 17
const PROMISED = `art_${'p'.repeat(22)}`
const STILL = `art_${'s'.repeat(22)}`
const GIF = `art_${'g'.repeat(22)}`
const CLIP = `art_${'c'.repeat(22)}`

type Late = 'left-out' | 'pending'

const app = (id: number, owner: string, lateMedia?: Late): Target => {
  const target = phone(id, owner)
  return lateMedia === undefined ? target : { ...target, config: { ...target.config, lateMedia } }
}

function ring(targetId: string, over: Partial<NcOutboxPayload> = {}): NcOutboxEnqueueInput {
  return {
    ruleId: 'rule-1',
    targetId,
    deviceId: CAMERA,
    recordKind: 'device-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    payload: {
      ruleName: 'Rang',
      delivery: 'immediate',
      priority: 4,
      media: 'best',
      mediaGif: true,
      subject: {
        deviceId: CAMERA,
        trackId: 'trk-1',
        className: 'doorbell',
        zones: [],
        timestamp: PHONE_NOW,
      },
      ...over,
    },
  }
}

interface Scene {
  readonly world: PhoneWorld
  readonly records: InMemoryRecords
  readonly outbox: NcOutbox
  readonly told: NcOutboxEntry[]
  readonly promises: { readonly meta: NcArtifactPublishMeta; readonly window: NcArtifactMaking }[]
  readonly givenUp: string[]
  /** How many times the footage of the row was made. */
  readonly renders: () => number
  /** The footage is ready (null: it could not be made). */
  finish(gif: boolean): void
  row(): Record<string, unknown> | undefined
}

function scene(
  targets: readonly Target[],
  options: { readonly promise?: boolean } & Partial<PhoneWorldOptions> = {},
): Scene {
  const { promise = true, dispatcher, ...rest } = options
  const promises: Scene['promises'] = []
  const givenUp: string[] = []
  let finish: (media: NcEventMedia) => void = () => undefined
  const footage = new Promise<NcEventMedia>((resolve) => {
    finish = resolve
  })
  const render = vi.fn(async (asked: NcEventMediaRequest): Promise<NcEventMedia> => {
    const media = await footage
    return { ...media, mp4: asked.wantMp4 ? media.mp4 : null }
  })
  const world = makePhoneWorld({
    rule: null,
    targets,
    withMedia: true,
    ...rest,
    dispatcher: {
      getMediaForOwner: async () => [
        makeTestMediaFile({
          kind: 'keyFrame',
          base64: Buffer.from('still').toString('base64'),
          sizeBytes: 5,
          timestamp: PHONE_NOW,
        }),
      ],
      renderEventMedia: render,
      indexArtifact: async (_bytes, _mime, meta, reserved) => ({
        artifactId:
          reserved?.artifactId ??
          (meta.kind === 'event-gif' ? GIF : meta.kind === 'event-clip' ? CLIP : STILL),
      }),
      ...(promise
        ? {
            reserveArtifact: async (_mime, meta, window) => {
              promises.push({ meta, window })
              return { artifactId: PROMISED, ownerRecordId: 'ncm_1' }
            },
          }
        : {}),
      giveUpArtifact: async ({ artifactId }) => {
        givenUp.push(artifactId)
      },
      ...dispatcher,
    },
  })
  const records = makeNcRecords()
  const told: NcOutboxEntry[] = []
  const outbox = new NcOutbox({
    records: records.records,
    logger: { ...silent },
    deliver: (entry) => world.dispatcher.deliver(entry),
    now: () => PHONE_NOW,
    onSent: async (entry) => {
      told.push(entry)
    },
  })
  return {
    world,
    records,
    outbox,
    told,
    promises,
    givenUp,
    renders: () => render.mock.calls.length,
    finish: (gif) =>
      finish({ gif: gif ? new Uint8Array([8]) : null, mp4: new Uint8Array([9]), audio: null }),
    row: () => [...(ncTable(records, 'outbox')?.values() ?? [])][0],
  }
}

const silent = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
  withTags: () => silent,
}

/** The files each push to one phone names; its links to the live view and the controls are not files. */
const attOf = (world: PhoneWorld, targetId: string): unknown[] =>
  world.pushes
    .filter((p) => p.targetId === targetId)
    .map((p) => {
      const att: unknown = p.plain['att']
      return Array.isArray(att) ? att.filter((item) => !String(item).includes('_GRANT:')) : att
    })

const ANDROID = app(1, 'anna', 'left-out')
const IPHONE = app(2, 'ivan', 'pending')
const OLD_IPHONE = app(3, 'otto')

/** Everything already under way has run; the footage is still not ready. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

describe('one phone, and a GIF still being made', () => {
  it('Android: the message leaves with the still alone, and the GIF joins the delivery when ready', async () => {
    const s = scene([ANDROID])
    await s.outbox.enqueue([ring(ANDROID.id)])
    await s.outbox.drainOnce()
    expect(attOf(s.world, ANDROID.id)).toEqual([[`IMAGE:artifact:${STILL}`]])
    expect(s.row()).toMatchObject({ status: 'sent', payload: { artifactIds: [STILL] } })
    expect(s.promises).toEqual([])

    s.finish(true)
    await vi.waitFor(() => expect(s.told).toHaveLength(2))
    expect(s.row()).toMatchObject({
      status: 'sent',
      payload: {
        artifactIds: [STILL, GIF],
        attachments: [
          { kind: 'still', artifactId: STILL },
          { kind: 'gif', artifactId: GIF },
        ],
      },
    })
    const ref = s.world.index.refOf(s.told[0]?.id ?? '') ?? ''
    const found = s.world.index.lookup(ref, 'anna')
    expect(found.ok && found.record.media.map((m) => m.artifactId)).toEqual([STILL, GIF])
    expect(s.world.pushes).toHaveLength(1)
  })

  it('an app that asks again: the message leaves with the id the GIF will have', async () => {
    const s = scene([IPHONE])
    await s.outbox.enqueue([ring(IPHONE.id)])
    await s.outbox.drainOnce()
    expect(attOf(s.world, IPHONE.id)).toEqual([
      [`IMAGE:artifact:${STILL}`, `GIF_PENDING:artifact:${PROMISED}`],
    ])
    expect(s.world.pushes[0]?.plain['media']).toEqual([{ t: 'IMAGE', bytes: 5 }])
    expect(s.promises[0]?.meta).toMatchObject({ kind: 'event-gif', readerUserIds: ['ivan'] })

    s.finish(true)
    await vi.waitFor(() => expect(s.told).toHaveLength(2))
    expect(s.row()).toMatchObject({ payload: { artifactIds: [STILL, PROMISED] } })
    expect(s.givenUp).toEqual([])
    expect(s.world.pushes).toHaveLength(1)
  })

  it('is promised for less than the five minutes the app asks for', async () => {
    const s = scene([IPHONE])
    await s.outbox.enqueue([ring(IPHONE.id, { mediaClipPostRollSec: 3_000 })])
    await s.outbox.drainOnce()
    const window = s.promises[0]?.window
    expect((window?.giveUpAtMs ?? Number.NaN) - PHONE_NOW).toBeLessThan(5 * 60_000)
    s.finish(true)
  })

  it('a GIF that could not be made is given up, and nothing more is sent', async () => {
    const s = scene([IPHONE])
    await s.outbox.enqueue([ring(IPHONE.id)])
    await s.outbox.drainOnce()
    s.finish(false)
    await vi.waitFor(() => expect(s.givenUp).toEqual([PROMISED]))
    expect(s.world.pushes).toHaveLength(1)
  })

  it.each([
    ['an app that said nothing', OLD_IPHONE, true, {}],
    ['a hub store that gave no id', IPHONE, false, {}],
    [
      'a rule that asks for a clip too, which has no word for "still being made"',
      IPHONE,
      true,
      { mediaClip: true },
    ],
  ])('%s: one message, once the GIF is in it', async (_what, target, promise, over) => {
    const s = scene([target], { promise })
    await s.outbox.enqueue([ring(target.id, over)])
    const draining = s.outbox.drainOnce()
    await settle()
    expect(s.world.pushes).toEqual([])
    s.finish(true)
    await draining
    const [att] = attOf(s.world, target.id)
    expect(att).toEqual(expect.arrayContaining([`GIF:artifact:${GIF}`]))
    expect(s.world.pushes).toHaveLength(1)
    expect(s.told).toHaveLength(1)
  })

  it('a row deleted before its GIF was ready stays deleted', async () => {
    const s = scene([ANDROID])
    await s.outbox.enqueue([ring(ANDROID.id)])
    await s.outbox.drainOnce()
    expect(await s.outbox.deleteEntry(s.told[0]?.id ?? '')).toBe(true)
    s.finish(true)
    await settle()
    expect(s.row()?.['status']).not.toBe('sent')
    expect(s.told).toHaveLength(1)
  })
})

describe('a group of phones that do not wait and members that do', () => {
  const HOME = group('home', 'anna', [
    { targetId: ANDROID.id },
    { targetId: IPHONE.id },
    { targetId: OLD_IPHONE.id },
    { targetId: 'chat-1' },
  ])
  const ALL = [ANDROID, IPHONE, OLD_IPHONE, chat('chat-1'), HOME]

  it('each gets one message: the first two at once, the others with the GIF', async () => {
    const s = scene(ALL)
    await s.outbox.enqueue([ring(HOME.id)])
    const draining = s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.world.pushes).toHaveLength(2))
    await settle()
    expect(attOf(s.world, ANDROID.id)).toEqual([[`IMAGE:artifact:${STILL}`]])
    expect(attOf(s.world, IPHONE.id)).toEqual([
      [`IMAGE:artifact:${STILL}`, `GIF_PENDING:artifact:${PROMISED}`],
    ])
    expect(s.world.chatMedia).toEqual([])
    // On the row before the others are sent to: a restart here sends to them alone.
    expect(s.row()).toMatchObject({
      status: 'pending',
      attempts: 0,
      payload: { memberRetry: { members: [OLD_IPHONE.id, 'chat-1'], reached: true, clean: true } },
    })

    s.finish(true)
    await draining
    expect(attOf(s.world, OLD_IPHONE.id)).toEqual([
      [`IMAGE:artifact:${STILL}`, `GIF:artifact:${PROMISED}`],
    ])
    expect(s.world.chatMedia).toEqual([['image', 'gif']])
    expect(s.world.pushes).toHaveLength(3)
    expect(s.renders()).toBe(1)
    expect(s.row()).toMatchObject({
      status: 'sent',
      attempts: 0,
      payload: { deliveredAt: PHONE_NOW, artifactIds: [STILL, PROMISED] },
    })
  })

  it('a restart in between sends to the ones that waited, and to nobody twice', async () => {
    const s = scene(ALL)
    await s.outbox.enqueue([ring(HOME.id)])
    void s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.row()).toHaveProperty('payload.memberRetry'))

    const after = scene(ALL)
    after.finish(true)
    const restarted = new NcOutbox({
      records: s.records.records,
      logger: silent,
      deliver: (entry) => after.world.dispatcher.deliver(entry),
      now: () => PHONE_NOW,
    })
    await restarted.load()
    await restarted.drainOnce()
    expect(after.world.pushes.map((p) => p.targetId)).toEqual([OLD_IPHONE.id])
    expect(after.world.chatMedia).toEqual([['image', 'gif']])
    expect(s.row()).toMatchObject({ status: 'sent' })
    s.finish(false)
  })

  it('a phone that could not be reached at once is sent to with the others, by its own rules', async () => {
    let refusals = 0
    const s = scene(ALL, {
      refuseMember: (id) => {
        if (id !== ANDROID.id || refusals > 0) return undefined
        refusals += 1
        return { success: false, error: 'no route', neverLeft: true }
      },
    })
    await s.outbox.enqueue([ring(HOME.id)])
    const draining = s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.row()).toHaveProperty('payload.memberRetry'))
    s.finish(true)
    await draining
    expect(attOf(s.world, ANDROID.id)).toEqual([[`IMAGE:artifact:${STILL}`]])
    expect(attOf(s.world, IPHONE.id)).toHaveLength(1)
    expect(s.row()).toMatchObject({ status: 'sent' })
  })

  it('phones alone: one send, each with what it does meanwhile', async () => {
    const both = group('both', 'anna', [{ targetId: ANDROID.id }, { targetId: IPHONE.id }])
    const s = scene([ANDROID, IPHONE, both])
    await s.outbox.enqueue([ring(both.id)])
    await s.outbox.drainOnce()
    expect(s.world.sends).toHaveLength(1)
    expect(attOf(s.world, ANDROID.id)).toEqual([[`IMAGE:artifact:${STILL}`]])
    expect(attOf(s.world, IPHONE.id)).toEqual([
      [`IMAGE:artifact:${STILL}`, `GIF_PENDING:artifact:${PROMISED}`],
    ])
    expect(s.row()).toMatchObject({ status: 'sent' })
    s.finish(true)
    await vi.waitFor(() => expect(s.told).toHaveLength(2))
  })

  it('a member kept for when the others fail keeps the group whole: everybody waits', async () => {
    const careful = group('careful', 'anna', [
      { targetId: ANDROID.id },
      { targetId: 'chat-1', onlyIfUndelivered: [ANDROID.id] },
    ])
    const s = scene([ANDROID, chat('chat-1'), careful])
    await s.outbox.enqueue([ring(careful.id)])
    const draining = s.outbox.drainOnce()
    await settle()
    expect(s.world.pushes).toEqual([])
    s.finish(true)
    await draining
    expect(s.world.pushes).toHaveLength(1)
    expect(s.world.chatMedia).toEqual([])
  })
})

describe('what the model is asked of a row sent in two rounds', () => {
  it('is asked once, and its answer holds for both', async () => {
    const HOME = group('home', 'anna', [{ targetId: ANDROID.id }, { targetId: 'chat-1' }])
    const ruleAi = vi.fn(async () => ({ text: 'A courier', images: 1, latencyMs: 1 }))
    const s = scene([ANDROID, chat('chat-1'), HOME], { dispatcher: { ruleAi } })
    await s.outbox.enqueue([ring(HOME.id, { ai: { shape: 'detection-immediate' } })])
    const draining = s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.world.pushes).toHaveLength(1))
    s.finish(true)
    await draining
    expect(s.world.chatMedia).toHaveLength(1)
    expect(ruleAi).toHaveBeenCalledTimes(1)
  })
})
