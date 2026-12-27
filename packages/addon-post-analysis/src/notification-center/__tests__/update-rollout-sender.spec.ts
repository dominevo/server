/**
 * A message is the queue's before it is forgotten (planning#1580), and an update
 * event that can join no rollout is said (D391).
 */
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { systemSubject, type NcIncomingEvent } from '../event-intake.js'
import {
  NcRolloutSender,
  OFFER_MAX_AGE_MS,
  type NcRolloutDelivery,
} from '../update-rollout-sender.js'
import { NcUpdateRollouts } from '../update-rollout.js'
import { NcUpdateRolloutStore } from '../update-rollout-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const MINUTE = 60_000

const EVENT: NcIncomingEvent = systemSubject({
  facts: { eventId: 'm-1', timestamp: 0, category: 'update.rollout', data: {} },
  kind: 'server-updated',
  subject: 'm-1',
  titleKey: 'system.server-updated.title',
  bodyKey: 'system.server-updated.body.list',
  textParams: { list: 'hub' },
})

function sender(answers: readonly (() => Promise<NcRolloutDelivery>)[]) {
  let now = 0
  const seen: NcIncomingEvent[] = []
  const queue = [...answers]
  const error = vi.fn()
  const subject = new NcRolloutSender({
    logger: { ...makeSilentLogger(), error },
    now: () => now,
    deliver: async (event) => {
      seen.push(event)
      return (queue.shift() ?? (async () => 'stored' as const))()
    },
  })
  return { subject, seen, error, wait: (ms: number) => (now += ms) }
}

describe('offering a message', () => {
  it('is not over on a stop, which tried nothing: it is offered again at once', async () => {
    const { subject, seen } = sender([async () => 'inactive'])
    expect(await subject.offer('m-1', EVENT, 0)).toBe(false)
    expect(await subject.offer('m-1', EVENT, 0)).toBe(true)
    expect(seen.map((event) => event.controls?.runActions)).toEqual([undefined, undefined])
  })

  const refused = async (): Promise<NcRolloutDelivery> => 'refused'
  const thrown = async (): Promise<NcRolloutDelivery> => {
    throw new Error('the store closed')
  }

  it.each([
    ['refused', refused],
    ['thrown', thrown],
  ] as const)('waits after an offer that was %s, and never runs the actions twice', async (_name, answer) => {
    const { subject, seen, wait } = sender([answer])
    expect(await subject.offer('m-1', EVENT, 0)).toBe(false)
    expect(await subject.offer('m-1', EVENT, 0)).toBe(false)
    expect(seen).toHaveLength(1)
    wait(2 * MINUTE)
    expect(await subject.offer('m-1', EVENT, 0)).toBe(true)
    expect(seen.map((event) => event.controls?.runActions)).toEqual([undefined, false])
  })

  it.each([
    ['refused', refused],
    ['thrown', thrown],
  ] as const)('gives up a message %s for a day, and says so', async (_name, answer) => {
    const { subject, error, wait } = sender([answer, answer])
    wait(OFFER_MAX_AGE_MS - 2 * MINUTE)
    expect(await subject.offer('m-1', EVENT, 0)).toBe(false)
    expect(error).not.toHaveBeenCalled()
    wait(2 * MINUTE)
    expect(await subject.offer('m-1', EVENT, 0)).toBe(true)
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('given up'),
      expect.objectContaining({ meta: expect.objectContaining({ id: 'm-1' }) }),
    )
  })

  it('does not offer a message that is still being offered', async () => {
    let answer: (value: NcRolloutDelivery) => void = () => undefined
    const { subject, seen } = sender([() => new Promise((resolve) => (answer = resolve))])
    const first = subject.offer('m-1', EVENT, 0)
    expect(await subject.offer('m-1', EVENT, 0)).toBe(false)
    answer('stored')
    expect(await first).toBe(true)
    expect(seen).toHaveLength(1)
  })
})

describe('an update event that names no node or no package', () => {
  it.each(['observeUpdating', 'observeLanded'] as const)('is said by %s', (observe) => {
    const warn = vi.fn()
    const logger = { ...makeSilentLogger(), warn }
    const rollouts = new NcUpdateRollouts({
      store: new NcUpdateRolloutStore({ records: makeNcRecords().records, logger }),
      logger,
      now: () => 0,
      nodeName: () => undefined,
      deliver: async () => 'stored',
      standing: {
        failed: vi.fn(),
        nodes: () => [],
        nodeUpdated: vi.fn(),
        stepsDone: vi.fn(),
        addonsInstalled: vi.fn(),
        serverRunning: vi.fn(),
      },
      availableIncoming: () => null,
      isNight: () => false,
    })
    rollouts[observe]({ kind: 'server-updated', subject: 'server-updated:?', data: {} })
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('names no node'),
      expect.objectContaining({ meta: expect.objectContaining({ kind: 'server-updated' }) }),
    )
  })
})
