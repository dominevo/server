/**
 * The device-report producer: the closed-window gate, idempotence, the three
 * states of a failed read (D393) and the silent all-null report (D391).
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, type Mock, vi } from 'vitest'
import { failedResult, queuedResult } from '../../__tests__/enqueue-fixtures.js'
import type { NcEnqueueResult } from '../../enqueue-result.js'
import type { NcOutbox } from '../../outbox.js'
import { NcTextCatalog } from '../../text-catalog.js'
import {
  NcDeviceReportProducer,
  type NcDeviceReportProducerDeps,
} from '../device-report-producer.js'
import type { NcDeviceReportRule } from '../device-report-rule.js'
import {
  counterOver,
  counterResult,
  type FakeHistory,
  fakeHistory,
  gaugeOver,
} from './history-fake.js'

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
    attachChart: true,
    targets: [{ targetId: 'phone' }],
    priority: 3,
    createdBy: 'u',
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 86_400_000,
    ...over,
  }
}

interface HarnessOptions {
  rule?: NcDeviceReportRule
  history?: FakeHistory
  now?: number
  publishChart?: NcDeviceReportProducerDeps['publishChart']
  renderChart?: NcDeviceReportProducerDeps['renderChart']
  enqueueAnswer?: () => NcEnqueueResult
  timeZone?: () => string | undefined
}

function harness(opts: HarnessOptions = {}) {
  const enqueue = vi.fn(
    async (_batch: EnqueueBatch): Promise<NcEnqueueResult> =>
      opts.enqueueAnswer?.() ?? queuedResult(1),
  )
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
    ...(opts.timeZone !== undefined ? { timeZone: opts.timeZone } : {}),
    ...(opts.publishChart !== undefined ? { publishChart: opts.publishChart } : {}),
    ...(opts.renderChart !== undefined ? { renderChart: opts.renderChart } : {}),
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

describe('the comparison with the window before (planning#1629)', () => {
  const DAY = 86_400_000
  const from = WINDOW_END - DAY
  /** 288 buckets of a day: 3 kWh in the window, 6 in the one before it. */
  const produced = (t: number): number => (t >= from ? 3 : 6) / 288
  const solar = (before: { t: number; value: number } | null = null) =>
    fakeHistory({ 'solar.energyKwh': counterOver(produced, before) })
  const bodyOf = async (h: ReturnType<typeof harness>): Promise<string> => {
    await h.producer.tick()
    return h.enqueue.mock.calls[0]?.[0]?.[0]?.payload.template?.body ?? ''
  }

  const reasonOf = (h: ReturnType<typeof harness>): unknown =>
    h.logger.info.mock.calls.find(([line]) => line.includes('no comparison'))?.[1]?.meta?.['reason']

  it('reads the equally long window that ends where this one begins', async () => {
    const h = harness({ history: solar() })
    expect(await bodyOf(h)).toContain('Produced 3 kWh, 3 kWh less than in the 24 h before')
    expect(h.history.queries.map((q) => [q.from, q.to])).toEqual([
      [from, WINDOW_END - 1],
      [from - DAY, from - 1],
    ])
  })

  it('names the real cause: a history that begins inside the window, or a read that failed', async () => {
    const young = harness({
      history: fakeHistory({
        'solar.energyKwh': (input) => {
          const read = counterOver(produced)(input)
          return { ...read, series: read.series.map((own) => ({ ...own, before: null })) }
        },
      }),
    })
    expect(await bodyOf(young)).not.toContain('before')
    expect(reasonOf(young)).toContain('solar.energyKwh has no value from before the window')
    const failed = harness({
      history: fakeHistory({
        'solar.energyKwh': counterOver(produced),
        'grid.importKwh': 'throw',
      }),
    })
    expect(await bodyOf(failed)).not.toContain('24 h before')
    expect(reasonOf(failed)).toContain('grid.importKwh could not be read')
  })

  it('a counter alone that was silent for hours compares with nothing', async () => {
    const gap = (t: number) =>
      t >= from + DAY / 2 && t < from + DAY / 2 + 3 * 3_600_000 ? null : produced(t)
    const h = harness({ history: fakeHistory({ 'solar.energyKwh': counterOver(gap) }) })
    expect(await bodyOf(h)).not.toContain('24 h before')
    expect(reasonOf(h)).toContain('solar')
  })

  it('an hour and a half without the sun, inside a part that is still drawn, is a gap', async () => {
    const missing = (t: number) => t >= from + DAY / 2 && t < from + DAY / 2 + 1.5 * 3_600_000
    const h = harness({
      history: fakeHistory({
        'solar.energyKwh': counterOver((t) => (missing(t) ? null : produced(t))),
        'solar.powerW': gaugeOver((t) => (missing(t) ? null : 900)),
      }),
    })
    expect(await bodyOf(h)).not.toContain('24 h before')
    expect(reasonOf(h)).toContain('solar')
  })

  it('a sun that set before the end of the window is no gap', async () => {
    const isSet = (t: number) => (t - from + 2 * DAY) % DAY >= DAY - 4 * 3_600_000
    const h = harness({
      history: fakeHistory({
        'solar.energyKwh': counterOver((t) => (isSet(t) ? null : produced(t))),
        'solar.powerW': gaugeOver((t) =>
          isSet(t) ? null : isSet(t + 300_000) || isSet(t - 300_000) ? 0 : 900,
        ),
      }),
    })
    expect(await bodyOf(h)).toContain('24 h before')
  })

  it('a window before that cannot be read costs the comparison, not the report', async () => {
    const h = harness({
      history: fakeHistory({
        'solar.energyKwh': (input) => {
          if (input.from < from) throw new Error('read down')
          return counterOver(produced)(input)
        },
      }),
    })
    expect(await bodyOf(h)).toContain('Produced 3 kWh')
    expect(h.markGenerated).toHaveBeenCalledTimes(1)
  })

  it('tells the hours in the zone of the site', async () => {
    const h = harness({
      history: fakeHistory({
        'solar.energyKwh': counterResult([3], { before: 100 }),
        'house.powerW': gaugeOver(() => 300),
      }),
      timeZone: () => 'Asia/Tokyo',
    })
    await h.producer.tick()
    // 20:05 UTC is 05:05 there.
    expect(JSON.stringify(h.enqueue.mock.calls[0]?.[0]?.[0]?.payload.content)).toContain('05:05')
  })
})

const CHART_ID = `art_${'H'.repeat(22)}`

describe('NcDeviceReportProducer chart attachment', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  const publish = (artifactId: string | null) =>
    vi.fn(async (_bytes: Uint8Array, _mime: string, _meta: unknown) => ({ artifactId }))

  it('attaches the published PNG to every row, image first', async () => {
    const publishChart = publish(CHART_ID)
    const h = harness({ publishChart, renderChart: async () => PNG })
    await h.producer.tick()
    const [batch] = h.enqueue.mock.calls[0] ?? []
    expect(batch?.[0]?.payload.artifacts).toEqual([
      {
        mediaType: 'image',
        artifactId: CHART_ID,
        mime: 'image/png',
        name: 'energy-summary.png',
        undrawn: true,
      },
    ])
    expect(publishChart).toHaveBeenCalledWith(
      PNG,
      'image/png',
      expect.objectContaining({
        deviceId: 42,
        ruleId: 'dr-1',
        capturedAt: WINDOW_END,
        targetIds: ['phone'],
      }),
    )
  })

  it('a render failure still delivers the text, logs the device, and stamps the window', async () => {
    const h = harness({
      publishChart: publish(CHART_ID),
      renderChart: async () => {
        throw new Error('rasteriser down')
      },
    })
    expect((await h.producer.tick()).sent).toBe(1)
    const [batch] = h.enqueue.mock.calls[0] ?? []
    expect(batch).toHaveLength(1)
    expect(batch?.[0]?.payload.artifacts).toBeUndefined()
    expect(batch?.[0]?.payload.template?.body).toContain('Produced')
    expect(h.markGenerated).toHaveBeenCalledWith('dr-1', WINDOW_END)
    expect(h.logger.warn).toHaveBeenCalledWith(
      'device-report: chart failed, delivering the text only',
      expect.objectContaining({ tags: { deviceId: 42 } }),
    )
  })

  it('a publish that throws, or that the hub store did not take, is text only too', async () => {
    const throwing = harness({
      publishChart: vi.fn(async () => {
        throw new Error('shelf full')
      }),
      renderChart: async () => PNG,
    })
    expect((await throwing.producer.tick()).sent).toBe(1)
    expect(throwing.enqueue.mock.calls[0]?.[0]?.[0]?.payload.artifacts).toBeUndefined()

    const noUrl = harness({ publishChart: publish(null), renderChart: async () => PNG })
    expect((await noUrl.producer.tick()).sent).toBe(1)
    expect(noUrl.enqueue.mock.calls[0]?.[0]?.[0]?.payload.artifacts).toBeUndefined()
    expect(noUrl.logger.warn).toHaveBeenCalledWith(
      'device-report: chart not attached, the hub store did not take it',
      expect.objectContaining({ tags: { deviceId: 42 } }),
    )
  })

  it('attachChart off renders and publishes nothing', async () => {
    const publishChart = publish(CHART_ID)
    const renderChart = vi.fn(async () => PNG)
    const h = harness({ rule: rule({ attachChart: false }), publishChart, renderChart })
    await h.producer.tick()
    expect(renderChart).not.toHaveBeenCalled()
    expect(publishChart).not.toHaveBeenCalled()
    expect(h.enqueue.mock.calls[0]?.[0]?.[0]?.payload.artifacts).toBeUndefined()
  })

  it('the real rasteriser makes a PNG out of a real read', async () => {
    const publishChart = publish(CHART_ID)
    const h = harness({ publishChart })
    await h.producer.tick()
    const bytes = publishChart.mock.calls[0]?.[0]
    expect(Array.from(bytes?.slice(0, 8) ?? [])).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ])
  })

  it('no artifact plane says so, and does not blame the public endpoint', async () => {
    const h = harness({ renderChart: async () => PNG })
    await h.producer.tick()
    const infos = h.logger.info.mock.calls.map((c) => String(c[0]))
    const warns = h.logger.warn.mock.calls.map((c) => String(c[0]))
    expect(infos.some((m) => m.includes('no artifact plane on this node'))).toBe(true)
    expect(warns.some((m) => m.includes('no reachable public endpoint'))).toBe(false)
  })

  it('a device with no heat pump does not log its heat pump share as a fault', async () => {
    const h = harness()
    await h.producer.tick()
    const logged = JSON.stringify(h.logger.info.mock.calls)
    expect(logged).toContain('shares not computed')
    expect(logged).not.toContain('heatPumpOfHousePct')
  })

  describe('a refused enqueue is retried, never stamped as delivered (planning#1505)', () => {
    it('marks nothing while the store refuses, and once when a later tick lands', async () => {
      let refuse = true
      const h = harness({ enqueueAnswer: () => (refuse ? failedResult() : queuedResult(1)) })
      expect(await h.producer.tick()).toMatchObject({ sent: 0, failed: 1 })
      expect(h.markGenerated).not.toHaveBeenCalled()
      refuse = false
      expect(await h.producer.tick()).toMatchObject({ sent: 1, failed: 0 })
      expect(h.markGenerated).toHaveBeenCalledTimes(1)
      expect(h.markGenerated).toHaveBeenCalledWith('dr-1', WINDOW_END)
      // The retry hands the outbox the rows it built the first time: no second render.
      expect(h.enqueue.mock.calls[1]?.[0]).toBe(h.enqueue.mock.calls[0]?.[0])
    })

    it('gives up after ten ticks: marks the window and logs an error on the device', async () => {
      const h = harness({ enqueueAnswer: () => failedResult() })
      for (let i = 0; i < 9; i += 1) await h.producer.tick()
      expect(h.markGenerated).not.toHaveBeenCalled()
      await h.producer.tick()
      expect(h.markGenerated).toHaveBeenCalledTimes(1)
      expect(h.logger.error).toHaveBeenCalledTimes(1)
      expect(h.logger.error.mock.calls[0]?.[1]).toMatchObject({ tags: { deviceId: 42 } })
    })
  })
})
