/**
 * A message is the queue's before it is forgotten (planning#1580), and an update
 * event that can join no rollout is said (D391).
 */
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { systemSubject, type NcIncomingEvent } from '../event-intake.js'
import { NcRolloutSender, type NcRolloutDelivery } from '../update-rollout-sender.js'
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
  const subject = new NcRolloutSender({
    logger: makeSilentLogger(),
    now: () => now,
    deliver: async (event) => {
      seen.push(event)
      return (queue.shift() ?? (async () => 'stored' as const))()
    },
  })
  return { subject, seen, wait: (ms: number) => (now += ms) }
}

describe('offering a message', () => {
  it('is over only when the queue stored it: not on a stop, not on a throw', async () => {
    const { subject, seen } = sender([
      async () => 'inactive',
      async () => {
        throw new Error('the store closed')
      },
    ])
    expect(await subject.offer('m-1', EVENT)).toBe(false)
    expect(await subject.offer('m-1', EVENT)).toBe(false)
    expect(await subject.offer('m-1', EVENT)).toBe(true)
    expect(seen).toHaveLength(3)
  })

  it('leaves a refused row to the queue first, and never runs the actions twice', async () => {
    const { subject, seen, wait } = sender([async () => 'refused'])
    expect(await subject.offer('m-1', EVENT)).toBe(false)
    expect(await subject.offer('m-1', EVENT)).toBe(false)
    expect(seen).toHaveLength(1)
    wait(2 * MINUTE)
    expect(await subject.offer('m-1', EVENT)).toBe(true)
    expect(seen.map((event) => event.controls?.runActions)).toEqual([undefined, false])
  })

  it('does not offer a message that is still being offered', async () => {
    let answer: (value: NcRolloutDelivery) => void = () => undefined
    const { subject, seen } = sender([() => new Promise((resolve) => (answer = resolve))])
    const first = subject.offer('m-1', EVENT)
    expect(await subject.offer('m-1', EVENT)).toBe(false)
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
      standing: { failed: vi.fn(), nodeUpdated: vi.fn(), stepsDone: vi.fn() },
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
