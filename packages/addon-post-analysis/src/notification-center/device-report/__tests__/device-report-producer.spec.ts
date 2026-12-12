/**
 * The device-report producer: the closed-window gate, idempotence, the three
 * states of a failed read (D393) and the silent all-null report (D391).
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, type Mock, vi } from 'vitest'
import type { NcOutbox } from '../../outbox.js'
import { NcTextCatalog } from '../../text-catalog.js'
import {
  NcDeviceReportProducer,
  type NcDeviceReportProducerDeps,
} from '../device-report-producer.js'
import type { NcDeviceReportRule } from '../device-report-rule.js'
import { counterResult, type FakeHistory, fakeHistory } from './history-fake.js'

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
}

function harness(opts: HarnessOptions = {}) {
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

describe('NcDeviceReportProducer chart attachment', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  const publish = (url: string | null) =>
    vi.fn(async (_bytes: Uint8Array, _mime: string, _meta: unknown) => ({
      url,
      artifactId: 'art-1',
    }))

  it('attaches the published PNG to every row, image first', async () => {
    const publishChart = publish('https://hub.example/nc-artifact/abc')
    const h = harness({ publishChart, renderChart: async () => PNG })
    await h.producer.tick()
    const [batch] = h.enqueue.mock.calls[0] ?? []
    expect(batch?.[0]?.payload.artifacts).toEqual([
      {
        mediaType: 'image',
        url: 'https://hub.example/nc-artifact/abc',
        mime: 'image/png',
        name: 'energy-summary.png',
      },
    ])
    expect(publishChart).toHaveBeenCalledWith(
      PNG,
      'image/png',
      expect.objectContaining({ deviceId: 42, ruleId: 'dr-1', capturedAt: WINDOW_END }),
    )
  })

  it('a render failure still delivers the text, logs the device, and stamps the window', async () => {
    const h = harness({
      publishChart: publish('https://hub.example/x'),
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

  it('a publish that throws, or answers no public url, is text only too', async () => {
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
      'device-report: chart not attached, no reachable public endpoint',
      expect.objectContaining({ tags: { deviceId: 42 } }),
    )
  })

  it('attachChart off renders and publishes nothing', async () => {
    const publishChart = publish('https://hub.example/x')
    const renderChart = vi.fn(async () => PNG)
    const h = harness({ rule: rule({ attachChart: false }), publishChart, renderChart })
    await h.producer.tick()
    expect(renderChart).not.toHaveBeenCalled()
    expect(publishChart).not.toHaveBeenCalled()
    expect(h.enqueue.mock.calls[0]?.[0]?.[0]?.payload.artifacts).toBeUndefined()
  })

  it('the real rasteriser makes a PNG out of a real read', async () => {
    const publishChart = publish('https://hub.example/x')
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
})
