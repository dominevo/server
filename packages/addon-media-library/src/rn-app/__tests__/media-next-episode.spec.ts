import { beforeEach, describe, expect, it } from 'vitest'
import {
  countdownSeconds,
  creditsStarted,
  enterPlayer,
  nextCardVisible,
  NEXT_CARD_LEAD_MS,
  noteAutoplayHandoff,
  resetStreak,
  shouldAskStillWatching,
} from '../media-next-episode.js'

const DURATION = 40 * 60_000

describe('creditsStarted — the one trigger of the next card', () => {
  it('is false before the last 30 s and true from them on', () => {
    expect(creditsStarted(DURATION - NEXT_CARD_LEAD_MS - 1, DURATION)).toBe(false)
    expect(creditsStarted(DURATION - NEXT_CARD_LEAD_MS, DURATION)).toBe(true)
    expect(creditsStarted(DURATION, DURATION)).toBe(true)
  })
  it('is false while the duration is unknown', () => {
    expect(creditsStarted(5_000, 0)).toBe(false)
  })
  it('is false for a clip shorter than the lead', () => {
    expect(creditsStarted(1_000, 20_000)).toBe(false)
  })
})

describe('nextCardVisible', () => {
  const base = {
    positionMs: DURATION - 20_000,
    durationMs: DURATION,
    ended: false,
    hasNext: true,
    dismissed: false,
  }
  it('shows in the credits window when a next episode exists', () => {
    expect(nextCardVisible(base)).toBe(true)
  })
  it('stays when the episode ended', () => {
    expect(nextCardVisible({ ...base, positionMs: 0, ended: true })).toBe(true)
  })
  it('never shows without a next episode, before the window, or once dismissed', () => {
    expect(nextCardVisible({ ...base, hasNext: false })).toBe(false)
    expect(nextCardVisible({ ...base, positionMs: 1_000 })).toBe(false)
    expect(nextCardVisible({ ...base, dismissed: true })).toBe(false)
  })
})

describe('countdownSeconds', () => {
  it('is null until 10 s remain, then counts the seconds left', () => {
    expect(countdownSeconds(DURATION - 20_000, DURATION)).toBeNull()
    expect(countdownSeconds(DURATION - 10_000, DURATION)).toBe(10)
    expect(countdownSeconds(DURATION - 4_200, DURATION)).toBe(5)
    expect(countdownSeconds(DURATION, DURATION)).toBe(0)
  })
})

describe('shouldAskStillWatching', () => {
  it('asks once the autoplayed count reaches the setting, only when it is on', () => {
    expect(shouldAskStillWatching({ enabled: true, after: 3, autoplayed: 2 })).toBe(false)
    expect(shouldAskStillWatching({ enabled: true, after: 3, autoplayed: 3 })).toBe(true)
    expect(shouldAskStillWatching({ enabled: false, after: 3, autoplayed: 9 })).toBe(false)
  })
})

describe('the autoplay streak', () => {
  beforeEach(() => resetStreak())
  it('a player opened by the person starts at zero', () => {
    expect(enterPlayer()).toBe(0)
  })
  it('each hand-off from an autoplay adds one', () => {
    enterPlayer()
    noteAutoplayHandoff()
    expect(enterPlayer()).toBe(1)
    noteAutoplayHandoff()
    expect(enterPlayer()).toBe(2)
  })
  it('a touch ends the streak', () => {
    enterPlayer()
    noteAutoplayHandoff()
    enterPlayer()
    resetStreak()
    noteAutoplayHandoff()
    expect(enterPlayer()).toBe(1)
  })
  it('opening an episode by hand after a streak starts again', () => {
    noteAutoplayHandoff()
    enterPlayer()
    expect(enterPlayer()).toBe(0)
  })
})
