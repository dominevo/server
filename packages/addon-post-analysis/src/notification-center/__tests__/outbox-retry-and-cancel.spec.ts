/**
 * planning#1169, the outbox half: a retry says so (rate-limited per row), and a row whose rule
 * is deleted is cancelled with a reason instead of retried.
 *
 * Disarm: replace the re-read with the mirror alone in `isRuleBackedRowGone` -> the malformed-rule case fails; remove `logRetry` -> the first two cases fail; remove the `ruleGone` guard in
 * `attempt` -> the dispatch-guard case fails; make `cancelRule` a no-op -> the cancel cases fail.
 */
import { describe, expect, it } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import {
  type NcDeliverResult,
  NcOutbox,
  type NcOutboxEnqueueInput,
  type NcOutboxEntry,
  type NcOutboxRecordKind,
  type NcRuleExistence,
  RULE_DELETED_REASON,
  isRuleBackedRowGone,
} from '../outbox.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcRuleStore } from '../rule-store.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const T0 = 1_000_000

interface LogLine {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly extras: unknown
}

function makeRecordingLogger(logs: LogLine[]): IScopedLogger {
  const record =
    (level: LogLine['level']) =>
    (message: string, extras?: unknown): void => {
      logs.push({ level, message, extras })
    }
  const logger: IScopedLogger = {
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

function input(
  ruleId: string,
  trackId: string,
  kind: NcOutboxRecordKind = 'object-event',
): NcOutboxEnqueueInput {
  return {
    ruleId,
    targetId: 'tgt-1',
    deviceId: 104,
    recordKind: kind,
    recordId: `ev-${trackId}`,
    trackId,
    payload: {
      ruleName: 'r',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId: 104,
        trackId,
        eventId: `ev-${trackId}`,
        className: 'person',
        zones: [],
        timestamp: 1_000,
      },
    },
  }
}

const FAILED: NcDeliverResult = {
  ok: false,
  error: 'relay 500',
  permanent: false,
}

function harness(opts?: { ruleGone?: (ruleId: string) => boolean }) {
  const world = makeNcRecords()
  const logs: LogLine[] = []
  const clock = { now: T0 }
  let delivered = 0
  const outbox = new NcOutbox({
    records: world.records,
    logger: makeRecordingLogger(logs),
    deliver: async () => {
      delivered += 1
      return FAILED
    },
    now: () => clock.now,
    backoffBaseMs: 1_000,
    backoffCapMs: 1_000,
    ...(opts?.ruleGone !== undefined
      ? {
          ruleGone: (entry: { ruleId: string }) => opts.ruleGone?.(entry.ruleId) === true,
        }
      : {}),
  })
  return { world, logs, clock, outbox, delivered: () => delivered }
}

const retryLines = (logs: readonly LogLine[]) =>
  logs.filter((l) => l.message === 'outbox delivery failed — will retry')

describe('a retry is logged', () => {
  it('first retry at warn with the device tag, rule, target, attempts and error', async () => {
    const h = harness()
    await h.outbox.enqueue([input('rule-1', 't1')])
    await h.outbox.drainOnce()
    const lines = retryLines(h.logs)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.level).toBe('warn')
    expect(lines[0]?.extras).toMatchObject({
      tags: { deviceId: 104 },
      meta: {
        ruleId: 'rule-1',
        targetId: 'tgt-1',
        attempts: 1,
        error: 'relay 500',
      },
    })
  })

  it('then at most once per window per row', async () => {
    const h = harness()
    await h.outbox.enqueue([input('rule-1', 't1')])
    for (let i = 0; i < 4; i += 1) {
      h.clock.now += 2_000
      await h.outbox.drainOnce()
    }
    expect(h.delivered()).toBe(4)
    expect(retryLines(h.logs)).toHaveLength(1)
    h.clock.now += 6 * 60_000
    await h.outbox.drainOnce()
    expect(retryLines(h.logs)).toHaveLength(2)
  })

  it('another row has its own window', async () => {
    const h = harness()
    await h.outbox.enqueue([input('rule-1', 't1'), input('rule-1', 't2')])
    await h.outbox.drainOnce()
    expect(retryLines(h.logs)).toHaveLength(2)
  })
})

describe('a deleted rule cancels its rows', () => {
  it('cancelRule moves the pending rows to dead with the reason, logs once, and stops retries', async () => {
    const h = harness()
    await h.outbox.enqueue([input('rule-1', 't1'), input('rule-1', 't2'), input('rule-2', 't3')])
    await h.outbox.drainOnce()
    h.clock.now += 2_000
    expect(await h.outbox.cancelRule('rule-1')).toBe(2)
    const table = ncTable(h.world, 'outbox')!
    const statuses = [...table.values()].map((r) => [r['ruleId'], r['status'], r['lastError']])
    expect(statuses).toContainEqual(['rule-1', 'dead', RULE_DELETED_REASON])
    expect(statuses).toContainEqual(['rule-2', 'pending', 'relay 500'])
    const before = h.delivered()
    await h.outbox.drainOnce()
    expect(h.delivered()).toBe(before + 1) // only rule-2's row
    const cancelLines = h.logs.filter((l) => l.message.includes('pending deliveries cancelled'))
    expect(cancelLines).toHaveLength(1)
    expect(cancelLines[0]?.extras).toMatchObject({
      meta: { ruleId: 'rule-1', cancelled: 2 },
    })
  })

  it('the dispatch guard cancels a row whose rule no longer exists instead of delivering it', async () => {
    const gone = new Set<string>()
    const h = harness({ ruleGone: (id) => gone.has(id) })
    await h.outbox.enqueue([input('rule-1', 't1')])
    await h.outbox.drainOnce()
    expect(h.delivered()).toBe(1)
    gone.add('rule-1')
    h.clock.now += 2_000
    await h.outbox.drainOnce()
    expect(h.delivered()).toBe(1)
    const row = [...ncTable(h.world, 'outbox')!.values()][0]!
    expect(row['status']).toBe('dead')
    expect(row['lastError']).toBe(RULE_DELETED_REASON)
    const line = h.logs.find((l) => l.message === 'outbox entry cancelled — its rule was deleted')
    expect(line?.extras).toMatchObject({
      tags: { deviceId: 104 },
      meta: { ruleId: 'rule-1' },
    })
  })
})

describe('isRuleBackedRowGone', () => {
  const entry = (kind: NcOutboxRecordKind): NcOutboxEntry => ({
    ...input('rule-1', 't1', kind),
    id: 'x',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 0,
    updatedAt: 0,
  })
  const store = (reread: NcRuleExistence['reread'], loaded = true): NcRuleExistence => ({
    isLoaded: () => loaded,
    get: () => null,
    skippedRows: () => [],
    reread,
  })
  const gone = async () => ({ kind: 'gone' as const })
  const quiet = () => makeRecordingLogger([])

  const judged: ReadonlyArray<readonly [NcOutboxRecordKind, boolean]> = [
    ['object-event', true],
    ['track-end', true],
    ['device-event', true],
    ['package-event', true],
    ['audio-event', true],
    ['audio-window', true],
    ['system-event', false],
    ['timelapse', false],
    ['ai-summary', false],
    ['calendar-events', false],
    ['device-report', false],
  ]

  it.each(judged)('kind %s: judged = %s', async (kind, expected) => {
    expect(await isRuleBackedRowGone(store(gone), entry(kind), quiet())).toBe(expected)
  })

  it('an unloaded rule list never cancels', async () => {
    expect(await isRuleBackedRowGone(store(gone, false), entry('object-event'), quiet())).toBe(
      false,
    )
  })

  it('a failed re-read keeps the row and says so', async () => {
    const logs: LogLine[] = []
    const failing = async () => {
      throw new Error('store down')
    }
    expect(
      await isRuleBackedRowGone(store(failing), entry('object-event'), makeRecordingLogger(logs)),
    ).toBe(false)
    expect(logs.some((l) => l.level === 'warn')).toBe(true)
  })

  it('a malformed rule (skipped by the load, unreadable on re-read) is NOT deleted', async () => {
    const world = makeNcRecords()
    world.seed('rules', { id: 'rule-1', data: { junk: 1 } })
    const rules = NcRuleStore.of(world.records, makeSilentLogger())
    await rules.load()
    expect(rules.get('rule-1')).toBeNull()
    expect(rules.skippedRows()?.map((r) => r.ruleId)).toEqual(['rule-1'])
    const logs: LogLine[] = []
    expect(await isRuleBackedRowGone(rules, entry('object-event'), makeRecordingLogger(logs))).toBe(
      false,
    )
    expect(logs.find((l) => l.level === 'warn')?.extras).toMatchObject({
      tags: { deviceId: 104 },
      meta: { ruleId: 'rule-1', answer: 'unreadable' },
    })
  })

  it('a rule really deleted from the store is gone', async () => {
    const world = makeNcRecords()
    const rules = NcRuleStore.of(world.records, makeSilentLogger())
    await rules.load()
    expect(await isRuleBackedRowGone(rules, entry('object-event'), quiet())).toBe(true)
  })
})
