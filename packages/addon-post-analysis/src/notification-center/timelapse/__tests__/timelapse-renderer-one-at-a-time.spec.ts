/**
 * Scheduled time-lapse exports run one at a time (planning#1742, D1348).
 *
 * Three windows closing in the same second ordered three exports at once; the disk the databases
 * share could not take it. The renderer now orders an export only when the one before it has
 * ended, whatever way it ended.
 */
import type { ExportRecord } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import {
  TIMELAPSE_EXPORT_LIFE_MS,
  TimelapseRenderError,
  TimelapseRenderer,
  type TimelapseRenderOutcome,
} from '../timelapse-renderer.js'

const WINDOW = { startMs: Date.UTC(2026, 0, 5, 22), endMs: Date.UTC(2026, 0, 6, 6) }
const CAMERAS = [11, 12, 13] as const
const RENDER_LIMIT_MS = 30 * 60_000

function makeExport(deviceId: number, state: ExportRecord['state']): ExportRecord {
  return {
    id: `exp-${String(deviceId)}`,
    deviceId,
    profile: 'main',
    fromMs: WINDOW.startMs,
    toMs: WINDOW.endMs,
    options: { includeAudio: false, maxLifeMs: 1, deleteAfterDownload: false },
    state,
    progressPct: null,
    fileBytes: 4_000_000,
    expiresAt: 0,
    deleteAfterDownload: false,
    downloadedAt: null,
    createdAt: 0,
    createdBy: 'nc',
    error: state === 'failed' ? 'the disk refused the file' : null,
  }
}

interface Harness {
  readonly renderer: TimelapseRenderer
  /** Cameras whose export was ordered, in order. */
  readonly ordered: number[]
  /** The most exports ordered and not ended at any one moment. */
  readonly mostOpen: () => number
  readonly end: (deviceId: number, state: ExportRecord['state']) => void
  readonly advance: (ms: number) => void
}

function makeHarness(maxWaiting?: number): Harness {
  const ordered: number[] = []
  const states = new Map<string, ExportRecord['state']>()
  let now = WINDOW.endMs + 300_000
  let mostOpen = 0
  const open = (): number => [...states.values()].filter((state) => state === 'rendering').length
  const renderer = new TimelapseRenderer({
    logger: makeSilentLogger(),
    now: () => now,
    // A yield, never a wait: the poll loop must let the test's own steps run.
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
    timeoutMs: RENDER_LIMIT_MS,
    ...(maxWaiting !== undefined ? { maxWaitingExports: maxWaiting } : {}),
    getAvailability: async () => ({
      ranges: [{ profile: 'main', startMs: WINDOW.startMs, endMs: WINDOW.endMs }],
      profilesWithFootage: ['main'],
    }),
    listTracks: async () => [],
    listDetectionEvents: async () => [],
    isDetectionOff: async () => false,
    listExports: async () => [],
    exportLifeMs: async () => TIMELAPSE_EXPORT_LIFE_MS,
    createExport: async (input) => {
      ordered.push(input.deviceId)
      states.set(`exp-${String(input.deviceId)}`, 'rendering')
      mostOpen = Math.max(mostOpen, open())
      return makeExport(input.deviceId, 'rendering')
    },
    getExport: async ({ exportId }) =>
      makeExport(Number(exportId.slice('exp-'.length)), states.get(exportId) ?? 'rendering'),
  })
  return {
    renderer,
    ordered,
    mostOpen: () => mostOpen,
    end: (deviceId, state) => {
      states.set(`exp-${String(deviceId)}`, state)
    },
    advance: (ms) => {
      now += ms
    },
  }
}

const render = (h: Harness, deviceId: number): Promise<TimelapseRenderOutcome> =>
  h.renderer.render({
    ruleId: `tl-${String(deviceId)}`,
    ruleName: 'Night',
    deviceId,
    window: WINDOW,
    cadenceSec: 30,
    framerate: 12,
  })

/** Lets the poll loops and the promise reactions that are due run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

describe('TimelapseRenderer — one export at a time', () => {
  it('orders the next export only when the one before it has ended', async () => {
    const h = makeHarness()
    const all = CAMERAS.map((camera) => render(h, camera))
    await settle()
    expect(h.ordered).toEqual([11])
    h.end(11, 'ready')
    await settle()
    expect(h.ordered).toEqual([11, 12])
    h.end(12, 'ready')
    await settle()
    h.end(13, 'ready')
    const outcomes = await Promise.all(all)
    expect(outcomes.map((o) => o.exportId)).toEqual(['exp-11', 'exp-12', 'exp-13'])
    expect(h.mostOpen()).toBe(1)
  })

  it('an export that failed does not hold the ones behind it', async () => {
    const h = makeHarness()
    const failed = render(h, 11)
    const next = render(h, 12)
    await settle()
    h.end(11, 'failed')
    await expect(failed).rejects.toMatchObject({ reason: 'export-failed' })
    await settle()
    expect(h.ordered).toEqual([11, 12])
    h.end(12, 'ready')
    await expect(next).resolves.toMatchObject({ exportId: 'exp-12' })
  })

  it('a render that waited longer than the time limit of one export still runs whole', async () => {
    const h = makeHarness()
    const first = render(h, 11)
    const late = render(h, 12)
    await settle()
    expect(h.ordered).toEqual([11])
    // The one ahead took longer than a whole render may: the wait is not the late one's time.
    h.advance(RENDER_LIMIT_MS + 60_000)
    h.end(11, 'ready')
    await first
    await settle()
    expect(h.ordered).toEqual([11, 12])
    h.end(12, 'ready')
    await expect(late).resolves.toMatchObject({ exportId: 'exp-12' })
  })

  it('refuses a render when the line is full, with a reason of its own', async () => {
    const h = makeHarness(1)
    const running = render(h, 11)
    await settle()
    const waiting = render(h, 12)
    await settle()
    const refused = render(h, 13)
    await expect(refused).rejects.toBeInstanceOf(TimelapseRenderError)
    await expect(refused).rejects.toMatchObject({ reason: 'export-queue-full' })
    expect(h.ordered).toEqual([11])
    h.end(11, 'ready')
    await running
    await settle()
    h.end(12, 'ready')
    await waiting
    expect(h.ordered).toEqual([11, 12])
  })
})
