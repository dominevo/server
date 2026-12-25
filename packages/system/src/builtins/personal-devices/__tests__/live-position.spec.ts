/**
 * Whose a position is when the clock of the phone runs ahead of the hub's (D1250): the hub's own
 * receive time decides beside the phone's `fixAt`. Every coordinate is invented.
 */
import { type LocationStatus, locationFix } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LivePosition, TRAIL_FAILURE_GRACE_MS } from '../devices/live-position.js'

const MINUTE = 60_000
const START = 1_700_000_000_000
const AHEAD = 4 * MINUTE

const logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

function world() {
  const state: { slice: LocationStatus | undefined; since: number | null; historyUp: boolean } = {
    slice: undefined,
    since: null,
    historyUp: true,
  }
  const position = new LivePosition({
    deviceId: 1,
    logger,
    read: () => state.slice,
    write: (status) => {
      state.slice = status
    },
    record: async (samples) => {
      if (!state.historyUp) throw new Error('history down')
      return { accepted: samples.length, refused: [] }
    },
    ownerSince: async () => state.since,
    dropNetworkNameBefore: vi.fn(),
    trailRecorded: vi.fn(),
  })
  return { state, position }
}

describe('a phone clock ahead of the hub', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const fix = { latitude: 10, longitude: 20, fixAt: START + AHEAD }

  it("empties a former owner's position dated after the change but received before it", async () => {
    const { state, position } = world()
    await position.apply([fix], START)
    expect(state.slice?.latitude).toBe(10)
    state.since = START + MINUTE
    vi.setSystemTime(START + 2 * MINUTE)
    expect(await position.dropFormerOwner()).toBe(true)
    expect(state.slice?.latitude).toBeNull()
    position.dispose()
  })

  it('never moves to a held fix received before the change', async () => {
    const { state, position } = world()
    state.historyUp = false
    await position.apply([fix], START)
    state.since = START + MINUTE
    state.historyUp = true
    await vi.advanceTimersByTimeAsync(TRAIL_FAILURE_GRACE_MS + 1)
    expect(state.slice).toBeUndefined()
    position.dispose()
  })

  it("keeps the new owner's position", async () => {
    const { state, position } = world()
    state.since = START
    const status = locationFix({ ...fix, fixAt: START + 1, now: START + 2 })
    await position.apply([{ latitude: 10, longitude: 20, fixAt: START + 1 }], START + 2)
    expect(state.slice).toEqual(status)
    expect(await position.dropFormerOwner()).toBe(false)
    position.dispose()
  })
})
