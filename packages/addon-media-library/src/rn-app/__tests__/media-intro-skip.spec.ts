import { describe, expect, it } from 'vitest'
import { creditsSkipVisible, introAction } from '../media-next-episode.js'
import {
  DEFAULT_MEDIA_PREFS,
  introSkipFor,
  parseMediaPrefs,
  useMediaPrefsStore,
} from '../media-prefs-store.js'
import { SPEED_OPTIONS } from '../media-tracks.js'

const INTRO = { startSec: 60, endSec: 90 }

describe('introAction — off, a button, or automatic', () => {
  it('does nothing outside the intro marker, whatever the setting', () => {
    for (const mode of ['off', 'button', 'auto'] as const) {
      expect(introAction({ mode, positionMs: 29 * 60_000, intro: INTRO, autoSkipped: false })).toBe(
        'none',
      )
      expect(introAction({ mode, positionMs: 10_000, intro: null, autoSkipped: false })).toBe(
        'none',
      )
    }
  })
  it('off shows nothing inside the intro', () => {
    expect(introAction({ mode: 'off', positionMs: 70_000, intro: INTRO, autoSkipped: false })).toBe(
      'none',
    )
  })
  it('button shows the button inside the intro', () => {
    expect(
      introAction({ mode: 'button', positionMs: 70_000, intro: INTRO, autoSkipped: false }),
    ).toBe('button')
  })
  it('automatic skips once; going back into the intro shows the button, not a second jump', () => {
    expect(
      introAction({ mode: 'auto', positionMs: 70_000, intro: INTRO, autoSkipped: false }),
    ).toBe('skip')
    expect(introAction({ mode: 'auto', positionMs: 70_000, intro: INTRO, autoSkipped: true })).toBe(
      'button',
    )
  })
})

describe('creditsSkipVisible — "Skip credits" on a film', () => {
  const credits = { startSec: 6_000 }
  it('shows from the credits marker when no next episode takes that place', () => {
    expect(
      creditsSkipVisible({ positionMs: 6_000_000, credits, hasNext: false, ended: false }),
    ).toBe(true)
    expect(
      creditsSkipVisible({ positionMs: 5_999_000, credits, hasNext: false, ended: false }),
    ).toBe(false)
  })
  it('never without a marker, with a next episode, or once the file ended', () => {
    expect(
      creditsSkipVisible({ positionMs: 6_000_000, credits: null, hasNext: false, ended: false }),
    ).toBe(false)
    expect(
      creditsSkipVisible({ positionMs: 6_000_000, credits, hasNext: true, ended: false }),
    ).toBe(false)
    expect(
      creditsSkipVisible({ positionMs: 6_000_000, credits, hasNext: false, ended: true }),
    ).toBe(false)
  })
})

describe('the intro setting belongs to the person, not to the device', () => {
  it('defaults to the button for a person who never chose, and while who is signed in is not known', () => {
    expect(introSkipFor(DEFAULT_MEDIA_PREFS, 'u1')).toBe('button')
    expect(introSkipFor(parseMediaPrefs('{"introSkipByUser":{"u1":"auto"}}'), null)).toBe('button')
  })
  it('each person reads their own choice on a shared device', () => {
    const prefs = parseMediaPrefs('{"introSkipByUser":{"u1":"auto","u2":"off"}}')
    expect(introSkipFor(prefs, 'u1')).toBe('auto')
    expect(introSkipFor(prefs, 'u2')).toBe('off')
    expect(introSkipFor(prefs, 'u3')).toBe('button')
  })
  it('refuses a value outside the choices, and a map that is not one', () => {
    expect(introSkipFor(parseMediaPrefs('{"introSkipByUser":{"u1":"always"}}'), 'u1')).toBe(
      'button',
    )
    expect(parseMediaPrefs('{"introSkipByUser":["auto"]}').introSkipByUser).toEqual({})
  })
  it("a choice saved for the whole device, before it was per person, is nobody's", () => {
    expect(introSkipFor(parseMediaPrefs('{"introSkip":"auto"}'), 'u1')).toBe('button')
  })
  it('one person choosing does not change what another one has', () => {
    useMediaPrefsStore.setState({ introSkipByUser: { u2: 'off' } })
    useMediaPrefsStore.getState().setIntroSkip('u1', 'auto')
    const prefs = useMediaPrefsStore.getState()
    expect(introSkipFor(prefs, 'u1')).toBe('auto')
    expect(introSkipFor(prefs, 'u2')).toBe('off')
  })
})

describe('speed', () => {
  it('offers 1.75 between 1.5 and 2', () => {
    expect(SPEED_OPTIONS.slice(-3)).toEqual([1.5, 1.75, 2])
  })
})
