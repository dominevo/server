/**
 * A tile-fallback miss says how the hold let the frame go (planning#1437), so a
 * miss with a LIVE worker can be told apart: pushed out by the count bound or the
 * byte ceiling, released by the runner, or cleared with the session.
 */
import { describe, expect, it, vi } from 'vitest'
import { type LeasedNativeFrame, NativeLeaseStore } from '../native-lease-store.js'
import { describeTileMiss, type TileMissFacts } from '../tile-miss-reason.js'

const mk = (byteLength: number): LeasedNativeFrame => ({ byteLength, free: vi.fn() })

function missFor(store: NativeLeaseStore<LeasedNativeFrame>, frameId: number): string {
  const facts: TileMissFacts = {
    frameId,
    wait: 'none',
    cutWaitMs: 500,
    holdExit: store.endReason(frameId),
    subjectTilesEnabled: true,
    sceneTilesEnabled: true,
    anyTileRetained: false,
  }
  return describeTileMiss(facts)
}

describe('describeTileMiss — the hold exit', () => {
  it('a frame pushed out by the count bound says count', () => {
    const store = new NativeLeaseStore({ budgetBytes: 1_000, maxFrames: 1 })
    store.put(1, mk(10))
    store.put(2, mk(10))
    expect(missFor(store, 1)).toContain('hold exit: count')
    expect(missFor(store, 1)).toContain('no retained tile for this frame')
  })

  it('a frame pushed out by the byte ceiling says memory', () => {
    const store = new NativeLeaseStore({ budgetBytes: 150, maxFrames: 8 })
    store.put(1, mk(100))
    store.put(2, mk(100))
    expect(missFor(store, 1)).toContain('hold exit: memory')
  })

  it('a released frame, a cleared store and a frame never held each say so', () => {
    const store = new NativeLeaseStore({ budgetBytes: 1_000, maxFrames: 8 })
    store.put(1, mk(10))
    store.put(2, mk(10))
    store.release(1)
    store.clear()
    expect(missFor(store, 1)).toContain('hold exit: released')
    expect(missFor(store, 2)).toContain('hold exit: cleared')
    expect(missFor(store, 99)).toContain('hold exit: not held or forgotten')
  })
})
