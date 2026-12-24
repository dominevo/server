/**
 * planning#1504: the centre serves the answers of a raised notification and hands them over.
 *
 * Disarm:
 *  - drop `saved` from the ports the centre builds -> "handed over as soon as it is saved" fails;
 *  - drop the hand-over from the drain tick -> "tried again by the drain tick" fails;
 *  - build the ports without the raise door -> "no door, no answers" fails.
 */
import type {
  InMemoryRecords,
  NotificationAnswerDeliverInput,
  NotificationAnswerDeliverOutput,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { ANSWER_HANDOVER_BACKOFF_MS } from '../content-answer-handover.js'
import type { AnswerLedgerStep } from '../content-answers.js'
import { NotificationCenter } from '../index.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const centers: NotificationCenter[] = []

afterEach(async () => {
  await Promise.all(centers.map((c) => c.stop()))
  centers.length = 0
})

interface Wired {
  readonly center: NotificationCenter
  readonly world: InMemoryRecords
  readonly calls: NotificationAnswerDeliverInput[]
  now: number
  respond: () => Promise<NotificationAnswerDeliverOutput>
}

interface WireOptions {
  readonly door?: boolean
  readonly content?: boolean
}

function wire(options: WireOptions = {}): Wired {
  const world = makeNcRecords()
  const calls: NotificationAnswerDeliverInput[] = []
  const blobs = new Map<string, Buffer>()
  const wired: Wired = {
    world,
    calls,
    now: 1_000_000,
    respond: async () => ({ status: 'accepted' }),
    center: new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: world.records,
      logger: makeSilentLogger(),
      now: () => wired.now,
      pruneWindows: ncPruneWindowsPort(),
      reviewBlobs: {
        write: async () => undefined,
        read: async () => Buffer.alloc(0),
        delete: async () => undefined,
      },
      ...(options.content === false
        ? {}
        : {
            contentBlobs: {
              write: async (id, bytes) => void blobs.set(id, bytes),
              read: async (id) => blobs.get(id) ?? Buffer.alloc(0),
              delete: async (id) => void blobs.delete(id),
            },
          }),
      dispatcher: {
        listTargets: async () => [
          { id: 'phone-ann', addonId: 'notifier', name: 'Phone', kind: 'push', enabled: true },
        ],
        send: async () => ({ success: true }),
        getMediaForOwner: async () => [],
        getDeviceName: async () => null,
      },
      ...(options.door === false
        ? {}
        : {
            raise: {
              describeArtifact: async () => null,
              listAddons: async () => [{ id: 'words', name: 'Words' }],
              deliverAnswer: (addonId, input) => {
                expect(addonId).toBe('words')
                calls.push(input)
                return wired.respond()
              },
            },
          }),
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      drainIntervalMs: 10,
      ruleReloadIntervalMs: 3_600_000,
    }),
  }
  centers.push(wired.center)
  return wired
}

const owner = { addonId: 'words', occurrenceKey: 'practice:1', userId: 'ann' }
const pending = (now: number): AnswerLedgerStep => ({
  step: 'w:haus',
  choice: 'a',
  at: now,
  savedAt: now,
  handed: 'pending',
  attempts: 0,
  nextAttemptAt: now,
})
const handedOf = (world: InMemoryRecords) =>
  [...ncTable(world, 'content-answers').values()].flatMap((row) =>
    Array.isArray(row['steps']) ? row['steps'].map((step) => Object(step).handed) : [],
  )

describe('the centre keeps and hands over the answers of a raised notification', () => {
  it('no door, no answers; no content store, no answers', () => {
    expect(wire({ door: false }).center.contentAnswersPorts()).toBeNull()
    expect(wire({ content: false }).center.contentAnswersPorts()).toBeNull()
    expect(wire().center.contentAnswersPorts()).not.toBeNull()
  })

  it('names the addon and the occurrence of a raised row, and nothing for an unknown row', async () => {
    const wired = wire()
    await wired.center.buildSendProvider()?.raise(
      Object.assign(
        {
          occurrenceKey: 'practice:1',
          recipients: [{ kind: 'target' as const, targetId: 'phone-ann' }],
          title: 'Practice',
          body: 'Three words',
        },
        { callerAddonId: 'words' },
      ),
    )
    const [id] = [...ncTable(wired.world, 'outbox').keys()]
    const ports = wired.center.contentAnswersPorts()
    expect(await ports?.raiseOf(id ?? '')).toEqual({
      addonId: 'words',
      occurrenceKey: 'practice:1',
      raisedAt: expect.any(Number),
    })
    expect(await ports?.raiseOf('nope')).toBeNull()
  })

  it('an answer is handed over as soon as it is saved, without a drain tick', async () => {
    const wired = wire()
    const ports = wired.center.contentAnswersPorts()
    await ports?.change(owner, () => ({ steps: [pending(wired.now)], value: null }))
    ports?.saved?.()
    await vi.waitFor(() => expect(handedOf(wired.world)).toEqual(['accepted']))
    expect(wired.calls).toMatchObject([
      { kind: 'step', occurrenceKey: 'practice:1', userId: 'ann', stepId: 'w:haus', attempt: 1 },
    ])
  })

  it('an answer its addon did not take is tried again by the drain tick', async () => {
    const wired = wire()
    wired.respond = async () => {
      throw new Error('no provider yet')
    }
    const ports = wired.center.contentAnswersPorts()
    await ports?.change(owner, () => ({ steps: [pending(wired.now)], value: null }))
    await wired.center.start({ evaluation: true })
    await vi.waitFor(() => expect(wired.calls).toHaveLength(1))
    wired.respond = async () => ({ status: 'accepted' })
    wired.now += ANSWER_HANDOVER_BACKOFF_MS[0] ?? 0
    await vi.waitFor(() => expect(handedOf(wired.world)).toEqual(['accepted']))
    expect(wired.calls.map((call) => call.attempt)).toEqual([1, 2])
  })
})

describe('the centre keeps and hands over the tapped choice of a raised notification', () => {
  it('no door, no choices; a node with no content store still keeps them', () => {
    expect(wire({ door: false }).center.raiseChoicePorts()).toBeNull()
    expect(wire({ content: false }).center.raiseChoicePorts()).not.toBeNull()
  })

  it('names the choices a raised row offered, and a tapped one is handed over as soon as it is saved', async () => {
    const wired = wire({ content: false })
    await wired.center.buildSendProvider()?.raise(
      Object.assign(
        {
          occurrenceKey: 'practice:1',
          recipients: [{ kind: 'target' as const, targetId: 'phone-ann' }],
          title: 'Practice',
          body: 'Three words',
          choices: [
            { id: 'h1', label: 'In 1 hour' },
            { id: 'tomorrow', label: 'Tomorrow' },
          ],
        },
        { callerAddonId: 'words' },
      ),
    )
    const [id] = [...ncTable(wired.world, 'outbox').keys()]
    const ports = wired.center.raiseChoicePorts()
    expect(await ports?.raiseOf(id ?? '')).toEqual({
      row: 'raised',
      raise: {
        addonId: 'words',
        occurrenceKey: 'practice:1',
        raisedAt: wired.now,
        choiceIds: ['h1', 'tomorrow'],
      },
    })
    // No row while the delivery is known is a lost fact, not "no such action".
    expect(await ports?.raiseOf('nope')).toEqual({ row: 'gone' })
    // A tombstone is known: the recipient deleted that delivery.
    await wired.world.records
      .kind(ncDurableRecordKinds.outbox)
      .put({ id: 'removed', data: { status: 'deleted', createdAt: wired.now } })
    expect(await ports?.raiseOf('removed')).toEqual({ row: 'deleted' })
    await ports?.changeRow(owner, (held) => ({
      steps: held.steps,
      choice: {
        choice: 'h1',
        at: wired.now,
        handed: 'pending',
        attempts: 0,
        nextAttemptAt: wired.now,
      },
      value: null,
    }))
    ports?.saved?.()
    await vi.waitFor(() => expect(wired.calls).toHaveLength(1))
    expect(wired.calls[0]).toMatchObject({
      kind: 'choice',
      choiceId: 'h1',
      userId: 'ann',
      attempt: 1,
    })
    expect(wired.calls[0]?.stepId).toBeUndefined()
  })
})
