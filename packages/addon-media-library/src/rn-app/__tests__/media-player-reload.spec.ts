import { describe, expect, it } from 'vitest'
import {
  failedLoadPosition,
  needsSeek,
  reloadPositionFor,
  resolveLoadSeek,
  sourceStartMs,
} from '../media-player-reload.js'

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

describe('a subtitle picked before the file loaded', () => {
  it('asks for no position: the title is not started over at a zero nobody asked for', () => {
    expect(
      reloadPositionFor({ externalId: null, delayMs: 0 }, { externalId: 's1', delayMs: 0 }, null),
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
  it('nothing when no file loaded: the first load resumes by its own rule', () => {
    expect(failedLoadPosition(null, null)).toBeNull()
  })
  it('the top, for a picture that was asked to start there', () => {
    expect(failedLoadPosition(null, 0)).toBe(0)
  })
})

describe('sourceStartMs — the start the file is opened at', () => {
  const first = {
    reloadAt: null,
    reachedMs: null,
    durationMs: 100_000,
    resumeAt: () => 60_000,
  }

  it('a first load resumes; a reload comes back; a new file for the same title goes on', () => {
    expect(sourceStartMs(first)).toBe(60_000)
    expect(sourceStartMs({ ...first, reachedMs: 70_000 })).toBe(70_000)
    expect(sourceStartMs({ ...first, reachedMs: 70_000, reloadAt: 80_000 })).toBe(80_000)
  })
  it('a file of unknown length is opened at the top, never past its end', () => {
    expect(sourceStartMs({ ...first, durationMs: null })).toBe(0)
  })
  it('only a start that turned out wrong is sought again', () => {
    expect(needsSeek(60_000, 60_000)).toBe(false)
    expect(needsSeek(0, 60_000)).toBe(true)
  })
})
