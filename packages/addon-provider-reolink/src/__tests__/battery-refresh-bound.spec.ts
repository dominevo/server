import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BATTERY_REFRESH_TICK_MS,
  BatteryHourlyRefresh,
  REFRESH_RUN_TIMEOUT_MS,
  REFRESH_STEP_TIMEOUT_MS,
  RETRY_BACKOFF_MS,
  type BatteryRefreshOutcome,
  type RefreshRunHandle,
  runRefreshSteps,
  staggerOffsetMs,
} from '../battery-hourly-refresh.js'
import { createRecordingLogger } from './clip-test-logger.js'

/**
 * planning#767 — a refresh whose step never answers must not pin the
 * single-flight forever: the run is bounded, a late result is discarded, the
 * wake path never waits on it, and every step says when it starts and ends.
 */

const MIN = 60_000
const HOUR = 60 * MIN
const DEVICE_ID = 640
const OFFSET = staggerOffsetMs(DEVICE_ID, HOUR)
const WINDOW_START = OFFSET + 2_000 * HOUR

interface Rig {
  readonly ctl: BatteryHourlyRefresh
  readonly logger: ReturnType<typeof createRecordingLogger>
  readonly calls: { refreshes: number }
  readonly state: { stamp: number | undefined }
  readonly hung: Array<(outcome: BatteryRefreshOutcome) => void>
  readonly stop: () => void
}

function rig(): Rig {
  const logger = createRecordingLogger()
  const calls = { refreshes: 0 }
  const state: Rig['state'] = { stamp: undefined }
  const hung: Rig['hung'] = []
  const ctl = new BatteryHourlyRefresh({
    deviceId: DEVICE_ID,
    logger,
    now: () => Date.now(),
    isAwake: () => true,
    intervalMs: () => HOUR,
    lastFullRefreshAt: () => state.stamp,
    wake: async () => true,
    refreshAll: (run: RefreshRunHandle) =>
      new Promise<BatteryRefreshOutcome>((resolve) => {
        calls.refreshes += 1
        run.setStep('device-info')
        hung.push(resolve)
      }),
    stamp: (at) => {
      state.stamp = at
    },
  })
  const timer = setInterval(() => void ctl.tick(), BATTERY_REFRESH_TICK_MS)
  return { ctl, logger, calls, state, hung, stop: () => clearInterval(timer) }
}

describe('a refresh run is bounded (planning#767)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(WINDOW_START)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('expires, names the running step, frees the single-flight and retries after the backoff', async () => {
    const r = rig()
    await vi.advanceTimersByTimeAsync(BATTERY_REFRESH_TICK_MS + REFRESH_RUN_TIMEOUT_MS + 1_000)
    expect(r.calls.refreshes).toBe(1)
    const warn = r.logger.warns.find((w) => w.message.includes('timed out'))
    expect(warn?.extras.tags).toEqual({ deviceId: DEVICE_ID })
    expect(JSON.stringify(warn?.extras.meta)).toContain('device-info')
    // The failed attempt is recorded: the backoff holds, then a second run starts.
    await vi.advanceTimersByTimeAsync(RETRY_BACKOFF_MS + 2 * BATTERY_REFRESH_TICK_MS)
    expect(r.calls.refreshes).toBe(2)
    r.stop()
  })

  it('a late result of the expired run never stamps the window', async () => {
    const r = rig()
    await vi.advanceTimersByTimeAsync(BATTERY_REFRESH_TICK_MS + REFRESH_RUN_TIMEOUT_MS + 1_000)
    r.hung[0]?.({ failed: [] })
    await vi.advanceTimersByTimeAsync(1)
    expect(r.state.stamp).toBeUndefined()
    r.stop()
  })

  it('says once, with its age, that a tick returned because a refresh is in flight', async () => {
    const r = rig()
    await vi.advanceTimersByTimeAsync(BATTERY_REFRESH_TICK_MS * 3)
    const said = r.logger.infos.filter((e) => e.message.includes('already in flight'))
    expect(said).toHaveLength(1)
    expect(said[0]?.extras.tags).toEqual({ deviceId: DEVICE_ID })
    expect(JSON.stringify(said[0]?.extras.meta)).toContain('inFlightMs')
    r.stop()
  })

  it('noteAwake does not wait for a refresh that is already running', async () => {
    const r = rig()
    await vi.advanceTimersByTimeAsync(BATTERY_REFRESH_TICK_MS + 1_000)
    let settled = false
    void r.ctl.noteAwake().then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(true)
    r.stop()
  })
})

describe('runRefreshSteps (planning#767)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('bounds a never-answering step, moves on, and logs each step start and end', async () => {
    const logger = createRecordingLogger()
    const ran: string[] = []
    const promise = runRefreshSteps({
      deviceId: DEVICE_ID,
      logger,
      stepTimeoutMs: REFRESH_STEP_TIMEOUT_MS,
      onStep: () => {},
      steps: [
        { name: 'battery', run: () => new Promise<boolean>(() => {}) },
        {
          name: 'device-info',
          run: async () => {
            ran.push('device-info')
          },
        },
      ],
    })
    await vi.advanceTimersByTimeAsync(REFRESH_STEP_TIMEOUT_MS + 10)
    const outcome = await promise
    expect(outcome.failed).toEqual(['battery'])
    expect(ran).toEqual(['device-info'])
    const messages = [...logger.infos, ...logger.warns].map((e) => e.message).join('\n')
    expect(messages).toContain('step start')
    expect(messages).toContain('step end')
    expect(messages).toContain('timed out')
    for (const line of [...logger.infos, ...logger.warns]) {
      expect(line.extras.tags).toEqual({ deviceId: DEVICE_ID })
    }
  })

  it('skips a step that asks to, with a log line, and reports it incomplete', async () => {
    const logger = createRecordingLogger()
    let called = false
    const outcome = await runRefreshSteps({
      deviceId: DEVICE_ID,
      logger,
      stepTimeoutMs: REFRESH_STEP_TIMEOUT_MS,
      onStep: () => {},
      steps: [
        {
          name: 'snapshot',
          skipIf: () => true,
          run: async () => {
            called = true
          },
        },
      ],
    })
    expect(called).toBe(false)
    expect(outcome.failed).toEqual(['snapshot'])
    expect(logger.infos.some((e) => e.message.includes('skipped'))).toBe(true)
  })
})
