/**
 * The device-report producer: the closed-window gate, idempotence, the three
 * states of a failed read (D393) and the silent all-null report (D391).
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, type Mock, vi } from 'vitest'
import type { NcOutbox } from '../../outbox.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { NcDeviceReportProducer } from '../device-report-producer.js'
import type { NcDeviceReportRule } from '../device-report-rule.js'
import { counterResult, fakeHistory, type FakeHistory } from './history-fake.js'

/** A logger whose four levels are spies; `child` / `withTags` answer itself. */
function recordingLogger(): IScopedLogger & {
  readonly info: Mock
  readonly warn: Mock
  readonly debug: Mock
  readonly error: Mock
} {
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    child: (): IScopedLogger => logger,
    withTags: (): IScopedLogger => logger,
  }
  return logger
}

type EnqueueBatch = Parameters<NcOutbox['enqueue']>[0]

const WINDOW_END = Date.UTC(2026, 11, 10, 20, 5) // 21:05 Europe/Berlin (CET)
const NOW = WINDOW_END + 60_000

function rule(over: Partial<NcDeviceReportRule> = {}): NcDeviceReportRule {
  return {
    id: 'dr-1',
    name: 'Energy',
    enabled: true,
    schedule: {
      windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 1260, endMinute: 1265 }],
      timezone: 'Europe/Berlin',
    },
    deviceId: 42,
    cap: 'energy-system',
    preset: 'energy-summary',
    windowHours: 24,
    targets: [{ targetId: 'phone' }],
    priority: 3,
    createdBy: 'u',
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 86_400_000,
    ...over,
  }
}

function harness(opts: { rule?: NcDeviceReportRule; history?: FakeHistory; now?: number } = {}) {
  const enqueue = vi.fn(async (_batch: EnqueueBatch) => 1)
  const markGenerated = vi.fn(async () => rule({ generatedAt: WINDOW_END }))
  const logger = recordingLogger()
  const history =
    opts.history ??
    fakeHistory({ 'solar.energyKwh': counterResult([1, 2]), 'grid.exportKwh': counterResult([1]) })
  const producer = new NcDeviceReportProducer({
    store: { listEnabled: () => [opts.rule ?? rule()], markGenerated },
    outbox: { enqueue },
    history,
    texts: new NcTextCatalog({ language: 'en' }),
    deviceName: () => 'Hybrid inverter',
    logger,
    now: () => opts.now ?? NOW,
  })
  return { producer, enqueue, markGenerated, logger, history }
}

describe('NcDeviceReportProducer', () => {
  it('delivers one batch under the real device id and stamps the window', async () => {
    const h = harness()
    expect(await h.producer.tick()).toEqual({
      examined: 1,
      sent: 1,
      empty: 0,
      skipped: 0,
      failed: 0,
    })
    const [batch] = h.enqueue.mock.calls[0] ?? []
    expect(batch).toHaveLength(1)
    expect(batch?.[0]).toMatchObject({
      ruleId: 'dr-1',
      targetId: 'phone',
      recordKind: 'device-report',
      deviceId: 42,
    })
    expect(h.markGenerated).toHaveBeenCalledWith('dr-1', WINDOW_END)
  })

  it('waits for the window to close', async () => {
    // Yesterday's window is delivered; today's is still open.
    const h = harness({
      now: Date.UTC(2026, 11, 10, 19, 0),
      rule: rule({ generatedAt: WINDOW_END - 86_400_000 }),
    })
    expect((await h.producer.tick()).skipped).toBe(1)
    expect(h.enqueue).not.toHaveBeenCalled()
    expect(h.history.queries).toHaveLength(0)
  })

  it('does nothing when no window closed within the lookback', async () => {
    // Thursday 2026-12-10; the rule runs on Mondays only.
    const h = harness({
      rule: rule({
        schedule: {
          windows: [{ days: [1], startMinute: 1260, endMinute: 1265 }],
          timezone: 'Europe/Berlin',
        },
      }),
    })
    expect((await h.producer.tick()).skipped).toBe(1)
    expect(h.history.queries).toHaveLength(0)
    expect(h.enqueue).not.toHaveBeenCalled()
  })

  it('does not deliver a window twice', async () => {
    const h = harness({ rule: rule({ generatedAt: WINDOW_END }) })
    expect((await h.producer.tick()).skipped).toBe(1)
    expect(h.enqueue).not.toHaveBeenCalled()
  })

  it('a failed listing stamps nothing and is retried next tick', async () => {
    const history = fakeHistory({ 'solar.energyKwh': counterResult([1]) })
    history.listFails = true
    const h = harness({ history })
    expect((await h.producer.tick()).failed).toBe(1)
    expect(h.markGenerated).not.toHaveBeenCalled()
    expect(h.enqueue).not.toHaveBeenCalled()
    expect(h.logger.warn).toHaveBeenCalledWith(
      'device-report rule failed',
      expect.objectContaining({ tags: { deviceId: 42 } }),
    )
  })

  it('every read failing sends nothing, stamps nothing, and warns once per window', async () => {
    const h = harness({ history: fakeHistory({ 'solar.energyKwh': 'throw' }) })
    await h.producer.tick()
    await h.producer.tick()
    expect(h.enqueue).not.toHaveBeenCalled()
    expect(h.markGenerated).not.toHaveBeenCalled()
    expect(h.logger.warn).toHaveBeenCalledTimes(1)
    expect(h.logger.warn.mock.calls[0]?.[1]).toMatchObject({ tags: { deviceId: 42 } })
  })

  it('a device that records nothing in the window sends nothing, logs why, and settles it', async () => {
    const h = harness({ history: fakeHistory({}) })
    expect((await h.producer.tick()).empty).toBe(1)
    expect(h.enqueue).not.toHaveBeenCalled()
    expect(h.logger.info).toHaveBeenCalledWith(
      expect.stringContaining('no value'),
      expect.objectContaining({ tags: { deviceId: 42 } }),
    )
    expect(h.markGenerated).toHaveBeenCalledWith('dr-1', WINDOW_END)
  })

  it('one failed line does not stop the report: it reads n/a and the rest is sent', async () => {
    const h = harness({
      history: fakeHistory({ 'solar.energyKwh': counterResult([2]), 'grid.exportKwh': 'throw' }),
    })
    expect((await h.producer.tick()).sent).toBe(1)
    const [batch] = h.enqueue.mock.calls[0] ?? []
    expect(JSON.stringify(batch)).toContain('n/a')
  })
})
