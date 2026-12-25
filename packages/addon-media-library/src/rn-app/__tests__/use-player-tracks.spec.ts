// @vitest-environment jsdom
/**
 * The player's track choice, through the hook that wires it (planning#1518): what the person chose
 * inside a series opens the next episode, and every pick in the sheet, an external subtitle file
 * included, is what the hub is asked to remember for that series.
 */
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { DEFAULT_MEDIA_PREFS, useMediaPrefsStore } from '../media-prefs-store.js'
import { resetUnsentPlaybackPrefsForTests } from '../use-playback-prefs.js'
import { usePlayerTracks } from '../use-player-tracks.js'
import { forgetStartPicks, startPickOf, useStartTracksStore } from '../media-start-tracks.js'
import { resetAsyncStorage } from './host-stubs/async-storage.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'

function wrapper({ children }: { children: ReactNode }): ReactNode {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return createElement(QueryClientProvider, { client }, children)
}

const AUDIO = [
  { index: 0, language: 'it', selected: true },
  { index: 1, language: 'ja' },
]
const TEXT = [
  { index: 0, language: 'en' },
  { index: 1, language: 'it' },
]
const remembered = () =>
  fakeHost.mutations.filter((m) => m.method === 'setSeriesLanguage').map((m) => m.input)

/** The player of one episode of series `s1`: the person prefers German audio (the file has none) and English subtitles. */
function openEpisode(series: unknown) {
  Object.assign(fakeHost.hub, {
    'auth.me': { id: 'u1' },
    'mediaLibrary.getPlaybackPrefs': {
      autoplayNext: null,
      stillWatching: null,
      stillWatchingAfter: null,
      introSkip: null,
      audioLanguage: 'de',
      subtitleLanguage: 'en',
    },
    'mediaLibrary.getSeriesLanguage': series,
    'mediaLibrary.setSeriesLanguage': series,
  })
  const view = renderHook(
    () => usePlayerTracks({ itemId: 'e1', seriesId: 's1', positionMs: () => 0 }),
    { wrapper },
  )
  act(() => {
    view.result.current.onAudioTracks({ audioTracks: AUDIO })
    view.result.current.onTextTracks({ textTracks: TEXT })
  })
  return view
}

beforeEach(() => {
  resetFakeHost()
  forgetStartPicks()
  resetAsyncStorage()
  resetUnsentPlaybackPrefsForTests()
  useMediaPrefsStore.setState({ ...DEFAULT_MEDIA_PREFS, hydrated: false })
})
afterEach(cleanup)

describe('the tracks an episode opens with', () => {
  it('what the person chose inside the series beats the preferred languages', async () => {
    const { result } = openEpisode({
      audioLanguage: 'ja',
      subtitleMode: 'off',
      subtitleLanguage: null,
    })
    await waitFor(() => expect(result.current.audio).toBe(1))
    expect(result.current.text).toBeNull()
  })

  it('a series with nothing chosen opens with the preferred languages', async () => {
    const { result } = openEpisode({
      audioLanguage: null,
      subtitleMode: null,
      subtitleLanguage: null,
    })
    await waitFor(() => expect(result.current.text).toBe(0))
    expect(result.current.audio).toBe(0)
  })
})

describe('a pick in the sheet is remembered for the series', () => {
  const NOTHING = { audioLanguage: null, subtitleMode: null, subtitleLanguage: null }
  const settled = async (view: ReturnType<typeof openEpisode>): Promise<void> => {
    await waitFor(() => expect(view.result.current.text).toBe(0))
  }

  it('an audio track', async () => {
    const view = openEpisode(NOTHING)
    await settled(view)
    act(() => view.result.current.pickAudio(1))
    expect(remembered()).toEqual([{ seriesId: 's1', audioLanguage: 'ja' }])
  })

  it('a subtitle track, and subtitles off', async () => {
    const view = openEpisode(NOTHING)
    await settled(view)
    act(() => view.result.current.pickText(1))
    act(() => view.result.current.pickText(null))
    expect(remembered()).toEqual([
      { seriesId: 's1', subtitleMode: 'language', subtitleLanguage: 'it' },
      { seriesId: 's1', subtitleMode: 'off' },
    ])
  })

  it('an external subtitle file, by its language: a remembered "off" no longer stands', async () => {
    const view = openEpisode({ audioLanguage: null, subtitleMode: 'off', subtitleLanguage: null })
    await waitFor(() => expect(view.result.current.audio).toBe(0))
    act(() => view.result.current.pickExternal('sub-9', 'fr'))
    expect(view.result.current.externalId).toBe('sub-9')
    expect(remembered()).toEqual([
      { seriesId: 's1', subtitleMode: 'language', subtitleLanguage: 'fr' },
    ])
  })

  it('an external file that names no language is shown and changes nothing remembered', async () => {
    const view = openEpisode(NOTHING)
    await settled(view)
    act(() => view.result.current.pickExternal('sub-9', null))
    expect(view.result.current.externalId).toBe('sub-9')
    expect(remembered()).toEqual([])
  })
})

describe('a track picked on the page before the start', () => {
  const NOTHING = { audioLanguage: null, subtitleMode: null, subtitleLanguage: null }
  const pick = useStartTracksStore.getState().pick

  it('is what the player opens with, over the preferences and the series', async () => {
    pick('e1', { audio: { language: 'ja', nth: 0 }, subtitles: { kind: 'off' } })
    const { result } = openEpisode({
      audioLanguage: 'it',
      subtitleMode: 'language',
      subtitleLanguage: 'it',
    })
    await waitFor(() => expect(result.current.audio).toBe(1))
    expect(result.current.text).toBeNull()
  })

  it('a subtitle file is in the first source, so nothing reloads', () => {
    pick('e1', { subtitles: { kind: 'file', id: 'file-1' } })
    const { result } = openEpisode(NOTHING)
    expect(result.current.externalId).toBe('file-1')
    expect(result.current.reloadAt.current).toBeNull()
  })

  it('a pick in the player wins, and the page then says that one', async () => {
    pick('e1', { audio: { language: 'it', nth: 0 }, subtitles: { kind: 'off' } })
    const { result } = openEpisode(NOTHING)
    await waitFor(() => expect(result.current.audio).toBe(0))
    act(() => result.current.pickAudio(1))
    act(() => result.current.pickText(0))
    expect(result.current).toMatchObject({ audio: 1, text: 0 })
    expect(startPickOf('e1')).toEqual({
      audio: { language: 'ja', nth: 0 },
      subtitles: { kind: 'track', track: { language: 'en', nth: 0 } },
    })
  })

  it('a title nobody picked for keeps nothing of a pick in the player', async () => {
    const { result } = openEpisode(NOTHING)
    await waitFor(() => expect(result.current.text).toBe(0))
    act(() => result.current.pickAudio(1))
    expect(startPickOf('e1')).toBeUndefined()
  })
})
