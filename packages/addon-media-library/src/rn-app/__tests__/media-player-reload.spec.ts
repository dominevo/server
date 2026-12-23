import { describe, expect, it } from 'vitest'
import { failedLoadPosition, reloadPositionFor, resolveLoadSeek } from '../media-player-reload.js'

describe('reloadPositionFor', () => {
  it('reloads at the position when the source changes', () => {
    expect(
      reloadPositionFor({ externalId: null, delayMs: 0 }, { externalId: 's1', delayMs: 0 }, 42_000),
    ).toBe(42_000)
    expect(
      reloadPositionFor(
        { externalId: 's1', delayMs: 0 },
        { externalId: 's1', delayMs: 100 },
        42_000,
      ),
    ).toBe(42_000)
    expect(
      reloadPositionFor({ externalId: 's1', delayMs: 0 }, { externalId: null, delayMs: 0 }, 42_000),
    ).toBe(42_000)
  })
  it('does not reload when the source stays: no stale position is left behind', () => {
    expect(
      reloadPositionFor({ externalId: 's1', delayMs: 0 }, { externalId: 's1', delayMs: 0 }, 9),
    ).toBeNull()
    expect(
      reloadPositionFor({ externalId: null, delayMs: 0 }, { externalId: null, delayMs: 300 }, 9),
    ).toBeNull()
  })
})

describe('resolveLoadSeek', () => {
  it('returns to the reload position and spends it', () => {
    expect(resolveLoadSeek(42_000, true, 5_000)).toEqual({
      seekMs: 42_000,
      consumeReload: true,
      markLoaded: false,
    })
  })
  it('resumes once per item', () => {
    expect(resolveLoadSeek(null, false, 5_000)).toEqual({
      seekMs: 5_000,
      consumeReload: false,
      markLoaded: true,
    })
    expect(resolveLoadSeek(null, true, 5_000).seekMs).toBeNull()
    expect(resolveLoadSeek(null, false, 0).seekMs).toBeNull()
  })
})

describe('failedLoadPosition — where Retry comes back to', () => {
  it('the last position the picture reached, so a failure in mid-film does not restart it', () => {
    expect(failedLoadPosition(null, 1_234_000)).toBe(1_234_000)
  })
  it('the position a reload was on its way to, when that reload is what failed', () => {
    expect(failedLoadPosition(42_000, 0)).toBe(42_000)
  })
  it('nothing when the picture never ran: the first load resumes by its own rule', () => {
    expect(failedLoadPosition(null, 0)).toBeNull()
  })
})
