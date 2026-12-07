import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import { AnalysisGate, PLAYBACK_IDLE_MS, type AnalysisSettings } from '../analysis-gate.js'
import { BACKLOG_RECHECK_MS, LaneQueue } from '../analysis-lanes.js'

interface Line {
  readonly level: string
  readonly message: string
  readonly meta: Record<string, unknown> | undefined
}

function capturingLogger(): { logger: IScopedLogger; lines: Line[] } {
  const lines: Line[] = []
  const write =
    (level: string) =>
    (message: string, extras?: { readonly meta?: Record<string, unknown> }): void => {
      lines.push({ level, message, meta: extras?.meta })
    }
  const logger: IScopedLogger = {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

const DEFAULTS: AnalysisSettings = {
  analysisWindowStart: '01:00',
  analysisWindowEnd: '07:00',
  analysisPauseStart: '',
  analysisPauseEnd: '',
}

/** Local wall-clock time on a fixed day, so the spec does not depend on the machine's zone. */
const at = (hour: number, minute = 0): number => new Date(2026, 0, 15, hour, minute).getTime()

interface Rig {
  readonly queue: LaneQueue<string>
  readonly gate: AnalysisGate
  readonly ran: string[]
  readonly lines: Line[]
  settings: AnalysisSettings
}

function rigWithGate(startAt: number, settings: AnalysisSettings = DEFAULTS): Rig {
  vi.setSystemTime(startAt)
  const { logger, lines } = capturingLogger()
  const state = { settings } as { settings: AnalysisSettings }
  const gate = new AnalysisGate({
    now: () => Date.now(),
    settings: () => state.settings,
    logger,
  })
  const ran: string[] = []
  const queue = new LaneQueue<string>({
    keyOf: (item) => item,
    run: async (item) => {
      ran.push(item)
    },
    onError: () => {},
    gate,
    logger,
  })
  return {
    queue,
    gate,
    ran,
    lines,
    get settings() {
      return state.settings
    },
    set settings(next) {
      state.settings = next
    },
  }
}

describe('analysis scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the backlog waiting outside the window and runs it once the window opens', async () => {
    const r = rigWithGate(at(15))
    r.queue.add('old-1', 'backlog')
    r.queue.add('old-2', 'backlog')
    await r.queue.settled()
    expect(r.ran).toEqual([])
    const paused = r.lines.filter((line) => line.message === 'analysis backlog paused')
    expect(paused).toHaveLength(1)
    expect(paused[0]?.meta).toEqual({ reason: 'outside-window', waiting: 2 })

    await vi.advanceTimersByTimeAsync(BACKLOG_RECHECK_MS * 5)
    expect(r.ran).toEqual([])
    expect(r.lines.filter((line) => line.message === 'analysis backlog paused')).toHaveLength(1)

    vi.setSystemTime(at(1, 30))
    await vi.advanceTimersByTimeAsync(BACKLOG_RECHECK_MS)
    expect(r.ran).toEqual(['old-1', 'old-2'])
    expect(r.lines.filter((line) => line.message === 'analysis backlog resumed')).toHaveLength(1)
    r.queue.dispose()
  })

  it('runs urgent work at 15:00, before the backlog', async () => {
    const r = rigWithGate(at(15))
    r.queue.add('old', 'backlog')
    r.queue.add('new', 'urgent')
    await r.queue.settled()
    expect(r.ran).toEqual(['new'])
    r.queue.dispose()
  })

  it('holds the backlog inside the pause window even inside the night window', async () => {
    const r = rigWithGate(at(3, 30), {
      ...DEFAULTS,
      analysisPauseStart: '03:00',
      analysisPauseEnd: '04:00',
    })
    r.queue.add('old', 'backlog')
    await r.queue.settled()
    expect(r.ran).toEqual([])
    expect(r.lines.find((line) => line.message === 'analysis backlog paused')?.meta).toEqual({
      reason: 'pause-window',
      waiting: 1,
    })
    vi.setSystemTime(at(4, 1))
    await vi.advanceTimersByTimeAsync(BACKLOG_RECHECK_MS)
    expect(r.ran).toEqual(['old'])
    r.queue.dispose()
  })

  it('parks the backlog for two minutes after a playback ping, then resumes', async () => {
    const r = rigWithGate(at(2))
    r.gate.notePlayback()
    r.queue.add('old', 'backlog')
    await r.queue.settled()
    expect(r.ran).toEqual([])
    expect(r.lines.find((line) => line.message === 'analysis backlog paused')?.meta).toEqual({
      reason: 'playing',
      waiting: 1,
    })
    await vi.advanceTimersByTimeAsync(PLAYBACK_IDLE_MS - BACKLOG_RECHECK_MS)
    expect(r.ran).toEqual([])
    await vi.advanceTimersByTimeAsync(BACKLOG_RECHECK_MS * 2)
    expect(r.ran).toEqual(['old'])
    r.queue.dispose()
  })

  it('handles a window that wraps midnight', () => {
    const r = rigWithGate(at(23, 30), {
      ...DEFAULTS,
      analysisWindowStart: '22:00',
      analysisWindowEnd: '06:00',
    })
    expect(r.gate.backlogVerdict()).toEqual({ open: true })
    vi.setSystemTime(at(5, 59))
    expect(r.gate.backlogVerdict()).toEqual({ open: true })
    vi.setSystemTime(at(6, 0))
    expect(r.gate.backlogVerdict()).toEqual({
      open: false,
      reason: 'outside-window',
    })
    vi.setSystemTime(at(12, 0))
    expect(r.gate.backlogVerdict()).toEqual({
      open: false,
      reason: 'outside-window',
    })
  })

  it('promotes a queued backlog item that becomes urgent', async () => {
    const r = rigWithGate(at(15))
    r.queue.add('old', 'backlog')
    await r.queue.settled()
    expect(r.ran).toEqual([])
    expect(r.queue.add('old', 'urgent')).toBe(false)
    await r.queue.settled()
    expect(r.ran).toEqual(['old'])
    r.queue.dispose()
  })

  it('parks on one timer: no spinning while the gate stays closed', async () => {
    const r = rigWithGate(at(15))
    r.queue.add('old-1', 'backlog')
    r.queue.add('old-2', 'backlog')
    await r.queue.settled()
    expect(vi.getTimerCount()).toBe(1)
    // Each urgent job restarts the drain, which parks again on the same timer.
    for (const id of ['u1', 'u2', 'u3']) {
      r.queue.add(id, 'urgent')
      await r.queue.settled()
    }
    expect(r.ran).toEqual(['u1', 'u2', 'u3'])
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(BACKLOG_RECHECK_MS * 10)
    expect(vi.getTimerCount()).toBe(1)
    r.queue.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('treats an invalid or partial pause window as none, logged once', () => {
    const r = rigWithGate(at(3), {
      ...DEFAULTS,
      analysisPauseStart: '03:00',
      analysisPauseEnd: '',
    })
    expect(r.gate.backlogVerdict()).toEqual({ open: true })
    expect(r.gate.backlogVerdict()).toEqual({ open: true })
    expect(r.lines.filter((line) => line.level === 'warn')).toHaveLength(1)
    r.settings = {
      ...DEFAULTS,
      analysisPauseStart: '25:99',
      analysisPauseEnd: '04:00',
    }
    expect(r.gate.backlogVerdict()).toEqual({ open: true })
  })
})
