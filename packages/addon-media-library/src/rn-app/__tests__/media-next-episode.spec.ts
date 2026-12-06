import { beforeEach, describe, expect, it } from 'vitest'
import {
  autoplayDue,
  countdownSeconds,
  CREDITS_COUNTDOWN_DELAY_MS,
  introSkipVisible,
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

describe('introSkipVisible', () => {
  const intro = { startSec: 10, endSec: 70 }
  it('is true from the start of the intro up to, not including, its end', () => {
    expect(introSkipVisible(9_999, intro)).toBe(false)
    expect(introSkipVisible(10_000, intro)).toBe(true)
    expect(introSkipVisible(69_999, intro)).toBe(true)
    expect(introSkipVisible(70_000, intro)).toBe(false)
  })
  it('is false without a marker', () => {
    expect(introSkipVisible(20_000, null)).toBe(false)
  })
})

describe('credits marker', () => {
  const credits = { startSec: 30 * 60 }
  const at = credits.startSec * 1000
  it('shows the card at the marker instead of 30 s before the end', () => {
    const base = {
      durationMs: DURATION,
      ended: false,
      hasNext: true,
      dismissed: false,
      credits,
    }
    expect(nextCardVisible({ ...base, positionMs: at - 1 })).toBe(false)
    expect(nextCardVisible({ ...base, positionMs: at })).toBe(true)
    expect(nextCardVisible({ ...base, positionMs: at, dismissed: true })).toBe(false)
    // the fixed lead no longer applies
    expect(
      nextCardVisible({
        ...base,
        positionMs: DURATION - 20_000,
        credits: { startSec: DURATION / 1000 },
      }),
    ).toBe(false)
  })
  it('starts the countdown 10 s after the card, 10 s long', () => {
    const start = at + CREDITS_COUNTDOWN_DELAY_MS
    expect(countdownSeconds(start - 1, DURATION, credits)).toBeNull()
    expect(countdownSeconds(start, DURATION, credits)).toBe(10)
    expect(countdownSeconds(start + 4_200, DURATION, credits)).toBe(6)
    expect(countdownSeconds(start + 10_000, DURATION, credits)).toBe(0)
  })
  it('autoplay is due when the countdown reaches zero, never without a marker', () => {
    const done = at + CREDITS_COUNTDOWN_DELAY_MS + 10_000
    expect(autoplayDue(done - 1, DURATION, credits)).toBe(false)
    expect(autoplayDue(done, DURATION, credits)).toBe(true)
    expect(autoplayDue(DURATION, DURATION, null)).toBe(false)
  })
  it('keeps today behaviour with no marker', () => {
    expect(creditsStarted(DURATION - NEXT_CARD_LEAD_MS, DURATION, null)).toBe(true)
    expect(countdownSeconds(DURATION - 10_000, DURATION, null)).toBe(10)
  })
})
