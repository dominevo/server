/**
 * The playback rules of the media surface: when progress is written, where a
 * resume starts, when an item is finished and which episode follows.
 */
import { describe, expect, it } from 'vitest'
import type { MediaContinueEntry, MediaItemSummary, MediaProgress } from '../media-model.js'
import {
  PROGRESS_WRITE_INTERVAL_MS,
  RESUME_REWIND_MS,
  formatClock,
  formatDuration,
  isFinished,
  movieEntry,
  continueCard,
  progressFraction,
  resumePositionMs,
  seekTarget,
  selectNextEpisode,
  selectPlayEntry,
  shouldWriteProgress,
} from '../media-progress.js'

const progress = (over: Partial<MediaProgress> = {}): MediaProgress => ({
  itemId: 'e1',
  positionMs: 600_000,
  durationMs: 2_400_000,
  updatedAt: 1,
  watched: false,
  ...over,
})

const episode = (
  id: string,
  season: number,
  number: number,
  over: Partial<MediaItemSummary> = {},
): MediaItemSummary => ({
  id,
  kind: 'episode',
  title: id,
  year: null,
  seriesId: 's1',
  seasonNumber: season,
  episodeNumber: number,
  posterPath: null,
  addedAt: 0,
  durationMs: 2_400_000,
  playable: true,
  progress: null,
  ...over,
})

describe('shouldWriteProgress', () => {
  const base = {
    lastWriteAt: 1_000,
    lastPositionMs: 100_000,
    now: 1_000,
    positionMs: 100_000,
    force: false,
  }

  it('writes nothing before the person got somewhere worth keeping', () => {
    expect(
      shouldWriteProgress({
        ...base,
        lastWriteAt: null,
        lastPositionMs: 0,
        positionMs: 2_000,
      }),
    ).toBe(false)
    expect(
      shouldWriteProgress({
        ...base,
        lastWriteAt: null,
        lastPositionMs: 0,
        positionMs: 6_000,
      }),
    ).toBe(true)
  })

  it('writes at most once per interval while playing', () => {
    const moved = { ...base, positionMs: 130_000 }
    expect(
      shouldWriteProgress({
        ...moved,
        now: 1_000 + PROGRESS_WRITE_INTERVAL_MS - 1,
      }),
    ).toBe(false)
    expect(
      shouldWriteProgress({
        ...moved,
        now: 1_000 + PROGRESS_WRITE_INTERVAL_MS,
      }),
    ).toBe(true)
  })

  it('skips a write when the position did not move since the last one', () => {
    expect(
      shouldWriteProgress({
        ...base,
        now: 1_000 + PROGRESS_WRITE_INTERVAL_MS * 2,
      }),
    ).toBe(false)
  })

  it('a forced write (pause, exit, end) ignores the interval but not an unmoved position', () => {
    expect(
      shouldWriteProgress({
        ...base,
        positionMs: 130_000,
        now: 1_001,
        force: true,
      }),
    ).toBe(true)
    expect(shouldWriteProgress({ ...base, now: 1_001, force: true })).toBe(false)
  })
})

describe('resumePositionMs', () => {
  it('starts from the top with no progress, a watched item or a barely started one', () => {
    expect(resumePositionMs(null, 2_400_000)).toBe(0)
    expect(resumePositionMs(progress({ watched: true }), 2_400_000)).toBe(0)
    expect(resumePositionMs(progress({ positionMs: 3_000 }), 2_400_000)).toBe(0)
  })

  it('starts from the top when the saved position is already in the closing 10 %', () => {
    expect(resumePositionMs(progress({ positionMs: 2_200_000 }), 2_400_000)).toBe(0)
  })

  it('resumes a few seconds before the saved position', () => {
    expect(resumePositionMs(progress({ positionMs: 600_000 }), 2_400_000)).toBe(
      600_000 - RESUME_REWIND_MS,
    )
  })
})

describe('isFinished / progressFraction / seekTarget', () => {
  it('finished from 90 % of a known duration only', () => {
    expect(isFinished(2_160_000, 2_400_000)).toBe(true)
    expect(isFinished(2_159_000, 2_400_000)).toBe(false)
    expect(isFinished(5_000, 0)).toBe(false)
  })

  it('a watched item reads full, a missing one empty', () => {
    expect(progressFraction(progress({ watched: true }), 2_400_000)).toBe(1)
    expect(progressFraction(null, 2_400_000)).toBe(0)
    expect(progressFraction(progress({ positionMs: 1_200_000 }), 2_400_000)).toBe(0.5)
  })

  it('a skip stays inside the file', () => {
    expect(seekTarget(5_000, -10_000, 100_000)).toBe(0)
    expect(seekTarget(95_000, 10_000, 100_000)).toBe(100_000)
    expect(seekTarget(50_000, 10_000, 100_000)).toBe(60_000)
  })
})

describe('selectNextEpisode', () => {
  const s5 = [
    episode('e22', 5, 22),
    episode('e21', 5, 21),
    episode('e23', 5, 23, { playable: false }),
    episode('e24', 5, 24),
  ]
  const s6 = [episode('f02', 6, 2), episode('f01', 6, 1)]

  it('the next playable episode of the same season, whatever the order of the list', () => {
    expect(selectNextEpisode(episode('e21', 5, 21), s5, s6)?.id).toBe('e22')
  })

  it('skips an episode that is not playable', () => {
    expect(selectNextEpisode(episode('e22', 5, 22), s5, s6)?.id).toBe('e24')
  })

  it('moves on to the first playable episode of the next season at a season end', () => {
    expect(selectNextEpisode(episode('e24', 5, 24), s5, s6)?.id).toBe('f01')
  })

  it('is null at the end of the series', () => {
    expect(selectNextEpisode(episode('e24', 5, 24), s5, [])).toBeNull()
  })
})

describe('selectPlayEntry', () => {
  it('resumes the episode in progress', () => {
    const eps = [
      episode('a', 1, 1, { progress: progress({ watched: true }) }),
      episode('b', 1, 2, { progress: progress() }),
      episode('c', 1, 3),
    ]
    expect(selectPlayEntry(eps)).toMatchObject({
      item: { id: 'b' },
      resume: true,
    })
  })

  it('with nothing in progress, plays the first episode not watched', () => {
    const eps = [episode('a', 1, 1, { progress: progress({ watched: true }) }), episode('b', 1, 2)]
    expect(selectPlayEntry(eps)).toMatchObject({
      item: { id: 'b' },
      resume: false,
    })
  })

  it('is null when no episode can be played', () => {
    expect(selectPlayEntry([episode('a', 1, 1, { playable: false })])).toBeNull()
  })
})

describe('continueCard', () => {
  const entry = (upNext: boolean, over: Partial<MediaProgress> = {}): MediaContinueEntry => ({
    item: episode('e', 1, 2),
    progress: progress({ positionMs: 0, ...over }),
    upNext,
  })
  it('an up-next entry shows the label, never a bar', () => {
    expect(continueCard(entry(true))).toEqual({ kind: 'upNext' })
  })
  it('an entry in progress shows its bar and what is left', () => {
    const card = continueCard(entry(false, { positionMs: 600_000 }))
    expect(card).toEqual({
      kind: 'resume',
      fraction: 0.25,
      remainingMs: 1_800_000,
    })
  })
})

describe('formatting', () => {
  it('a compact length and a player clock', () => {
    expect(formatDuration(5_280_000)).toBe('1h 28m')
    expect(formatDuration(972_000)).toBe('16m')
    expect(formatClock(1_565_000)).toBe('26:05')
    expect(formatClock(3_725_000)).toBe('1:02:05')
  })
})

describe('movieEntry', () => {
  const progress = (positionMs: number, watched = false): MediaProgress => ({
    itemId: 'm1',
    positionMs,
    durationMs: 6_000_000,
    watched,
    updatedAt: 1,
  })
  it('plays from the top with no progress, a watched movie or a barely started one', () => {
    expect(movieEntry(null, 6_000_000)).toEqual({
      resume: false,
      positionMs: 0,
    })
    expect(movieEntry(progress(3_000_000, true), 6_000_000).resume).toBe(false)
    expect(movieEntry(progress(2_000), 6_000_000).resume).toBe(false)
  })
  it('resumes where the player will start, less the rewind', () => {
    expect(movieEntry(progress(600_000), 6_000_000)).toEqual({
      resume: true,
      positionMs: 600_000 - RESUME_REWIND_MS,
    })
  })
})
