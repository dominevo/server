/**
 * planning#1754: what a row keeps between the phones that are told at once and the members that wait
 * for the GIF, and how long the first message may wait.
 *
 * Disarm: the outbox not writing `told` -> a snooze or a deleted rule in between loses what the phones got.
 * `memberFloors` ignored by `planFootage` -> a round for nobody. The footage not filed when the send
 * throws -> the retry names an id nobody will ever fill. `withinMs` around the reservation or the store
 * removed -> the message never leaves.
 */
import { PERSONAL_GROUP_KEY } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ANDROID,
  attOf,
  IPHONE,
  PROMISED,
  ring,
  scene,
  type SceneOptions,
  settle,
  STILL,
} from './support/footage-scene.js'
import { chat, group } from './support/phone-world.js'

const HOME = group('home', 'anna', [{ targetId: ANDROID.id }, { targetId: 'chat-1' }])
const ALL = [ANDROID, chat('chat-1'), HOME]
const never = (): Promise<never> => new Promise(() => undefined)

afterEach(() => {
  vi.useRealTimers()
})

describe('what the row keeps between the two rounds', () => {
  it('the phones have their entry at once, with the words and the files they got', async () => {
    const s = scene(ALL)
    await s.outbox.enqueue([ring(HOME.id)])
    const draining = s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.told).toHaveLength(1))
    expect(s.told[0]).toMatchObject({
      status: 'pending',
      payload: {
        toldMembers: [ANDROID.id],
        artifactIds: [STILL, PROMISED],
        attachments: [
          { kind: 'still', artifactId: STILL },
          { kind: 'gif', artifactId: PROMISED },
        ],
      },
    })
    expect(s.told[0]?.payload.renderedTitle).toBeTruthy()

    s.finish(true)
    await draining
    await settle()
    expect(s.row()).toMatchObject({
      status: 'sent',
      payload: {
        artifactIds: [STILL, PROMISED],
        attachments: [
          { kind: 'still', artifactId: STILL },
          { kind: 'gif', artifactId: PROMISED },
        ],
      },
    })
    expect(s.row()).not.toHaveProperty('payload.toldMembers')
  })

  it('a snooze in between: the row is sent, with what the phones got and who they are', async () => {
    // Silenced once the first round left: how often one round asks the gate is not this spec's.
    let left = false
    const s = scene(ALL, {
      snoozeGate: async () => (left ? 'snooze-1' : null),
      refuseMember: () => {
        left = true
        return undefined
      },
    })
    await s.outbox.enqueue([ring(HOME.id)])
    await s.outbox.drainOnce()
    expect(s.world.chatMedia).toEqual([])
    expect(s.row()).toMatchObject({
      status: 'sent',
      payload: { toldMembers: [ANDROID.id], artifactIds: [STILL, PROMISED] },
    })
    expect(s.row()).toHaveProperty('payload.renderedTitle')
    s.finish(false)
    await vi.waitFor(() => expect(s.row()).toHaveProperty('payload.withdrawnArtifactId', PROMISED))
    expect(s.row()).toMatchObject({ payload: { artifactIds: [STILL] } })
  })

  it('a rule deleted in between: sent for the phones that were told, never dead', async () => {
    let gone = false
    const s = scene(ALL, {
      ruleGone: () => gone,
      refuseMember: () => {
        gone = true
        return undefined
      },
    })
    await s.outbox.enqueue([ring(HOME.id)])
    await s.outbox.drainOnce()
    expect(s.row()).toMatchObject({
      status: 'sent',
      lastError: 'rule-deleted',
      payload: { toldMembers: [ANDROID.id] },
    })
    s.finish(true)
  })

  it('the pending rows of a rule discarded in between: sent for the phones that were told', async () => {
    const s = scene(ALL)
    await s.outbox.enqueue([ring(HOME.id)])
    const draining = s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.row()).toHaveProperty('payload.memberRetry'))
    await s.outbox.cancelRule('rule-1')
    expect(s.row()).toMatchObject({ status: 'sent', payload: { toldMembers: [ANDROID.id] } })
    s.finish(true)
    await draining
  })

  it('a phone that refused for good is named on the row when the others are done', async () => {
    const three = group('three', 'anna', [
      { targetId: ANDROID.id },
      { targetId: IPHONE.id },
      { targetId: 'chat-1' },
    ])
    const s = scene([ANDROID, IPHONE, chat('chat-1'), three], {
      refuseMember: (id) =>
        id === ANDROID.id ? { success: false, error: 'unregistered' } : undefined,
    })
    await s.outbox.enqueue([ring(three.id)])
    const draining = s.outbox.drainOnce()
    await vi.waitFor(() => expect(s.told).toHaveLength(1))
    expect(s.told[0]?.payload.toldMembers).toEqual([IPHONE.id])
    s.finish(true)
    await draining
    expect(s.row()).toMatchObject({ status: 'sent' })
    expect(s.row()?.['lastError']).toContain('unregistered')
  })
})

describe('no second round when nobody would be told', () => {
  const off = { ...chat('chat-1'), enabled: false }
  it.each([
    ['its target is off', [ANDROID, off, HOME], HOME.id],
    [
      'it is off in the group',
      [
        ANDROID,
        chat('chat-1'),
        group('g', 'anna', [{ targetId: ANDROID.id }, { targetId: 'chat-1', enabled: false }]),
      ],
      'g',
    ],
    [
      'it takes only more urgent ones',
      [
        ANDROID,
        chat('chat-1'),
        group('g', 'anna', [{ targetId: ANDROID.id }, { targetId: 'chat-1', minPriority: 5 }]),
      ],
      'g',
    ],
    [
      'it is another person’s target',
      [
        ANDROID,
        chat('chat-1', 'otto'),
        {
          ...HOME,
          config: { ...HOME.config, [PERSONAL_GROUP_KEY]: true },
        },
      ],
      HOME.id,
    ],
  ])('the member left would not be told: %s', async (_why, targets, id) => {
    const s = scene(targets)
    await s.outbox.enqueue([ring(id)])
    await s.outbox.drainOnce()
    expect(s.row()).toMatchObject({ status: 'sent' })
    expect(s.row()?.['lastError'] ?? null).toBeNull()
    expect(s.warned).toEqual([])
    expect(s.world.sends).toHaveLength(1)
    expect(attOf(s.world, ANDROID.id)).toHaveLength(1)
    s.finish(true)
  })

  it('the phone that would leave first is off: one round, with the GIF, for the others', async () => {
    const s = scene([{ ...ANDROID, enabled: false }, chat('chat-1'), HOME])
    s.finish(true)
    await s.outbox.enqueue([ring(HOME.id)])
    await s.outbox.drainOnce()
    expect(s.world.sends).toHaveLength(1)
    expect(s.world.chatMedia).toEqual([['image', 'gif']])
    expect(s.row()).toMatchObject({ status: 'sent' })
  })

  it('a member outside its hours is asked with the GIF, and leaves no error on the row', async () => {
    const alarmOnly = group('g', 'anna', [
      { targetId: ANDROID.id },
      { targetId: 'chat-1', when: { kind: 'alarm', deviceId: 9, states: ['armed_away'] } },
    ])
    const s = scene([ANDROID, chat('chat-1'), alarmOnly])
    s.finish(true)
    await s.outbox.enqueue([ring('g')])
    await s.outbox.drainOnce()
    expect(s.row()).toMatchObject({ status: 'sent' })
    expect(s.row()?.['lastError'] ?? null).toBeNull()
    expect(s.warned).toEqual([])
    expect(s.world.logs.map((line) => line.message)).not.toContain(
      'group retry ended with members unreached',
    )
  })
})

describe('an id that will not be filled', () => {
  it('is not sent by the retry of a send that threw', async () => {
    let calls = 0
    const s = scene([IPHONE], {
      beforeSend: () => {
        calls += 1
        if (calls === 1) throw new Error('the notifier restarted')
      },
    })
    await s.outbox.enqueue([ring(IPHONE.id)])
    await s.outbox.drainOnce()
    expect(s.row()).toMatchObject({ status: 'pending', attempts: 1 })
    s.finish(false)
    await vi.waitFor(() => expect(s.givenUp).toEqual([PROMISED]))
    s.later(60_000)
    await s.outbox.drainOnce()
    expect(attOf(s.world, IPHONE.id)).toEqual([[`IMAGE:artifact:${STILL}`]])
    expect(s.row()).toMatchObject({ status: 'sent', payload: { artifactIds: [STILL] } })
  })

  it('is still sent by that retry once the GIF is there', async () => {
    let calls = 0
    const s = scene([IPHONE], {
      beforeSend: () => {
        calls += 1
        if (calls === 1) throw new Error('the notifier restarted')
      },
    })
    await s.outbox.enqueue([ring(IPHONE.id)])
    await s.outbox.drainOnce()
    s.finish(true)
    await settle()
    s.later(60_000)
    await s.outbox.drainOnce()
    expect(attOf(s.world, IPHONE.id)).toEqual([
      [`IMAGE:artifact:${STILL}`, `GIF_PENDING:artifact:${PROMISED}`],
    ])
    expect(s.givenUp).toEqual([])
  })
})

describe('how long the message may wait for the hub store', () => {
  const realTimeout = globalThis.setTimeout
  /** Sealing a push and drawing a picture are real work, whatever the clock says. */
  const work = (): Promise<void> => new Promise((resolve) => realTimeout(resolve, 60))
  /** The scene once `afterMs` passed, having checked that nothing left before. */
  const tell = async (options: SceneOptions, afterMs: number) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const s = scene([IPHONE], options)
    await s.outbox.enqueue([ring(IPHONE.id)])
    void s.outbox.drainOnce()
    await work()
    await vi.advanceTimersByTimeAsync(afterMs - 1)
    await work()
    expect(s.world.pushes).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await work()
    return s
  }

  it('an id that does not come within a second: it leaves without, and a late id is given back', async () => {
    let answer: (value: { artifactId: string; ownerRecordId: string }) => void = () => undefined
    const s = await tell(
      { dispatcher: { reserveArtifact: () => new Promise((resolve) => (answer = resolve)) } },
      1_000,
    )
    expect(attOf(s.world, IPHONE.id)).toEqual([[`IMAGE:artifact:${STILL}`]])
    s.finish(true)
    await work()
    answer({ artifactId: PROMISED, ownerRecordId: 'ncm_1' })
    await work()
    expect(s.givenUp).toEqual([PROMISED])
  })

  it('a still that is not stored in time: the message leaves, and an app that reads by id shows no picture', async () => {
    const s = await tell({ dispatcher: { indexArtifact: never } }, 5_000)
    expect(s.world.pushes).toHaveLength(1)
    expect(s.world.pushes[0]?.plain['media']).toBeUndefined()
    expect(s.world.logs.map((line) => line.message)).toContain(
      'notification leaves without waiting any longer',
    )
  })

  it('a still that cannot be read in time: the message leaves without it', async () => {
    const s = await tell({ dispatcher: { getMediaForOwner: never } }, 4_000)
    expect(s.world.pushes).toHaveLength(1)
  })
})
