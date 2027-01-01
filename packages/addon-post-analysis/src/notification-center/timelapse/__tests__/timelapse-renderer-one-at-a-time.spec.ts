/**
 * Scheduled time-lapse exports run one at a time (planning#1742, D1348).
 *
 * Three windows closing in the same second ordered three exports at once; the disk the databases
 * share could not take it. The renderer now orders an export only when the one before it has
 * ended, whatever way it ended.
 */
import type { ExportRecord, IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  TIMELAPSE_EXPORT_LIFE_MS,
  TimelapseRenderer,
  type TimelapseRenderOutcome,
  type TimelapseRenderPorts,
  type TimelapseRenderRequest,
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

/** A step that never answers. */
const never = <T>(): Promise<T> => new Promise<T>(() => undefined)

/** The bound one step of a turn gets in these specs: real time, so short. */
const STEP_LIMIT_MS = 30

interface Harness {
  readonly renderer: TimelapseRenderer
  /** Exports cancelled, in order. */
  readonly cancelled: string[]
  /** Every log line's message. */
  readonly said: string[]
  /** Cameras whose export was ordered, in order. */
  readonly ordered: number[]
  /** The most exports ordered and not ended at any one moment. */
  readonly mostOpen: () => number
  readonly end: (deviceId: number, state: ExportRecord['state']) => void
  readonly advance: (ms: number) => void
}

function makeHarness(over: Partial<TimelapseRenderPorts> = {}): Harness {
  const ordered: number[] = []
  const cancelled: string[] = []
  const said: string[] = []
  const say = (message: string): void => {
    said.push(message)
  }
  const logger: IScopedLogger = {
    debug: say,
    info: say,
    warn: say,
    error: say,
    child: () => logger,
    withTags: () => logger,
  }
  const states = new Map<string, ExportRecord['state']>()
  let now = WINDOW.endMs + 300_000
  let mostOpen = 0
  const open = (): number => [...states.values()].filter((state) => state === 'rendering').length
  const renderer = new TimelapseRenderer({
    logger,
    now: () => now,
    // A yield, never a wait: the poll loop must let the test's own steps run.
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
    timeoutMs: RENDER_LIMIT_MS,
    stepTimeoutMs: STEP_LIMIT_MS,
    cancelExport: async ({ exportId }) => {
      cancelled.push(exportId)
      states.set(exportId, 'failed')
    },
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
    ...over,
  })
  return {
    renderer,
    cancelled,
    said,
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

const render = (
  h: Harness,
  deviceId: number,
  over: Partial<TimelapseRenderRequest> = {},
): Promise<TimelapseRenderOutcome> =>
  h.renderer.render({
    ruleId: `tl-${String(deviceId)}`,
    ruleName: 'Night',
    deviceId,
    window: WINDOW,
    cadenceSec: 30,
    framerate: 12,
    ...over,
  })

/** Ends each export as soon as it is ordered, until every render has ended. */
async function endAll(h: Harness, all: readonly Promise<unknown>[]): Promise<void> {
  let open = true
  const done = Promise.allSettled(all).then(() => {
    open = false
  })
  while (open) {
    for (const deviceId of h.ordered) h.end(deviceId, 'ready')
    await settle()
  }
  await done
}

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

  it('one rule on 22 cameras: every one is made, in turn, none refused', async () => {
    const h = makeHarness()
    const cameras = Array.from({ length: 22 }, (_, index) => 100 + index)
    const all = cameras.map((camera) => render(h, camera))
    await endAll(h, all)
    const outcomes = await Promise.all(all)
    expect(outcomes).toHaveLength(22)
    expect(h.ordered).toEqual(cameras)
    expect(h.mostOpen()).toBe(1)
  })

  it('the Test of a person goes before the scheduled renders that wait, and says it waits', async () => {
    const h = makeHarness()
    const scheduled = CAMERAS.map((camera) => render(h, camera))
    await settle()
    const test = render(h, 14, { byPerson: true })
    await settle()
    expect(h.said).toContain('timelapse export waits for its turn')
    await endAll(h, [...scheduled, test])
    expect(h.ordered).toEqual([11, 14, 12, 13])
  })

  it('a step that never answers ends its turn: the next export is ordered', async () => {
    const h = makeHarness({
      exportLifeMs: () => never<number>(),
    })
    const stuck = render(h, 11)
    await expect(stuck).rejects.toMatchObject({ reason: 'export-timeout' })
    expect(h.ordered).toEqual([])
    expect(h.cancelled).toEqual([])
  })

  it('a poll that never answers ends the turn too, and the export is cancelled', async () => {
    const h = makeHarness({ getExport: () => never<ExportRecord>() })
    const stuck = render(h, 11)
    const next = render(h, 12)
    next.catch(() => undefined)
    await settle()
    // Each poll is given up after its own bound; the render's limit then ends the turn.
    h.advance(RENDER_LIMIT_MS + 1)
    await expect(stuck).rejects.toMatchObject({ reason: 'export-timeout' })
    expect(h.cancelled).toEqual(['exp-11'])
    await settle()
    expect(h.ordered).toEqual([11, 12])
  })

  it('an export that timed out is cancelled before the next one is ordered', async () => {
    const h = makeHarness()
    const slow = render(h, 11)
    const next = render(h, 12)
    await settle()
    h.advance(RENDER_LIMIT_MS + 1)
    await expect(slow).rejects.toMatchObject({ reason: 'export-timeout' })
    expect(h.cancelled).toEqual(['exp-11'])
    expect(h.said).toContain('timelapse export cancelled after its timeout')
    await endAll(h, [next])
    expect(h.ordered).toEqual([11, 12])
    expect(h.mostOpen()).toBe(1)
  })

  it('a cancel that never answers does not hold the turn, and the line says it was left', async () => {
    const h = makeHarness({ cancelExport: () => never<void>() })
    const slow = render(h, 11)
    const next = render(h, 12)
    await settle()
    h.advance(RENDER_LIMIT_MS + 1)
    await expect(slow).rejects.toMatchObject({ reason: 'export-timeout' })
    expect(h.said).toContain('timelapse export left running after its timeout — its turn ends')
    await endAll(h, [next])
    expect(h.ordered).toEqual([11, 12])
  })

  it('a waiting render whose rule was removed or switched off is dropped, with a line', async () => {
    const h = makeHarness()
    let wanted = true
    const running = render(h, 11)
    const dropped = render(h, 12, { stillWanted: () => wanted })
    const kept = render(h, 13, { stillWanted: () => true })
    await settle()
    wanted = false
    h.end(11, 'ready')
    await running
    await expect(dropped).rejects.toMatchObject({ reason: 'rule-gone' })
    expect(h.said).toContain('timelapse render dropped — its rule was removed or switched off')
    await endAll(h, [kept])
    expect(h.ordered).toEqual([11, 13])
  })
})
