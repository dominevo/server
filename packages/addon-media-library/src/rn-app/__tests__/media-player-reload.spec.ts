import { describe, expect, it } from 'vitest'
import { reloadPositionFor, resolveLoadSeek } from '../media-player-reload.js'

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
