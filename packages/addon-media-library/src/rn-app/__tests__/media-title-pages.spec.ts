// @vitest-environment jsdom
/**
 * The film page beyond its main button: what it says of the title and of its file, the tracks picked
 * before the start, the trailer, and the page of a computer.
 */
import { createElement } from 'react'
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { DEFAULT_MEDIA_PREFS, useMediaPrefsStore } from '../media-prefs-store.js'
import { forgetStartPicks, startPickOf } from '../media-start-tracks.js'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { Linking, Platform, windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

type Wire = Readonly<Record<string, unknown>>

const track = (kind: string, language: string | null, over: Wire = {}): Wire => ({
  index: 0,
  kind,
  codec: kind === 'video' ? 'h264' : kind === 'audio' ? 'aac' : 'subrip',
  language,
  isDefault: false,
  isForced: false,
  ...over,
})
const file = (over: Wire = {}): Wire => ({
  container: 'matroska',
  sizeBytes: 1,
  durationMs: 6_720_000,
  probed: true,
  streams: [
    track('video', null, { height: 1080 }),
    track('audio', 'it', { isDefault: true }),
    track('audio', 'en'),
    track('subtitle', 'it'),
  ],
  ...over,
})
const movie = (over: Wire = {}): Wire => ({
  id: 'm1',
  kind: 'movie',
  title: 'The Ash Lighthouse',
  year: 2023,
  addedAt: 1,
  durationMs: 6_720_000,
  playable: true,
  overview: 'A keeper comes home.',
  file: file(),
  externalSubtitles: [],
  ...over,
})
const details = (over: Wire = {}): Wire => ({
  itemId: 'm1',
  genres: ['Drama', 'Mystery'],
  runtimeMinutes: 112,
  certification: '12+',
  creators: [],
  directors: [{ id: 1, name: 'Ilde Rovasio', photoPath: null }],
  writers: [],
  cast: [],
  guestStars: [],
  ...over,
})
const mount = (hub: Record<string, HubAnswer> = {}) =>
  mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
    'mediaLibrary.getItem': movie(),
    'mediaLibrary.getItemDetails': details(),
    'mediaLibrary.getProgress': null,
    ...hub,
  })
const LEFT = {
  itemId: 'm1',
  positionMs: 603_000,
  durationMs: 6_720_000,
  watched: false,
  updatedAt: 5,
}

beforeEach(() => {
  forgetStartPicks()
  Linking.opened.length = 0
  useMediaPrefsStore.setState({ ...DEFAULT_MEDIA_PREFS, hydrated: true })
})
afterEach(() => {
  cleanup()
  Platform.OS = 'ios'
  windowSize.width = 390
})

describe('what the film page says', () => {
  it('the rating and the genres under the title, and the facts of the file', async () => {
    const view = mount()
    const meta = await view.findByTestId('media-title-meta')
    await waitFor(() => expect(meta.textContent).toContain('12+'))
    expect(meta.textContent).toContain('Drama, Mystery')
    const facts = view.getByTestId('media-facts')
    expect(facts.textContent).toBe('Video1080pAudioItalian, EnglishSubtitlesItalian')
  })

  it('says nothing of a file nobody has read yet', async () => {
    const view = mount({
      'mediaLibrary.getItem': movie({ file: file({ probed: false, streams: [] }) }),
    })
    await view.findByText('The Ash Lighthouse')
    expect(view.queryByTestId('media-facts')).toBeNull()
    expect(view.queryByTestId('media-start-tracks')).toBeNull()
  })
})

describe('audio and subtitles before the start', () => {
  it('says what the film opens with, and keeps what is picked for the player', async () => {
    const view = mount()
    const row = await view.findByTestId('media-start-tracks')
    expect(row.textContent).toContain('Italian · subtitles off')
    fireEvent.click(row)
    const sheet = await view.findByTestId('media-track-sheet')
    fireEvent.click(within(sheet).getByText('English'))
    fireEvent.click(within(sheet).getAllByText('Italian')[1]!)
    await waitFor(() => expect(row.textContent).toContain('English · subtitles: Italian'))
    expect(startPickOf('m1')).toEqual({
      audio: { language: 'en', nth: 0 },
      subtitles: { kind: 'track', track: { language: 'it', nth: 0 } },
    })
  })

  it('in a browser only the subtitle files beside the film can be chosen', async () => {
    Platform.OS = 'web'
    windowSize.width = 1440
    const none = mount()
    await none.findByTestId('media-facts')
    expect(none.queryByTestId('media-start-tracks')).toBeNull()
    none.unmount()
    const beside = {
      id: 'f1',
      language: 'it',
      forced: false,
      format: 'srt',
      label: '',
      path: '/f1',
    }
    const view = mount({ 'mediaLibrary.getItem': movie({ externalSubtitles: [beside] }) })
    fireEvent.click(await view.findByTestId('media-start-tracks'))
    fireEvent.click(await view.findByText('Italian · File'))
    expect(startPickOf('m1')).toEqual({ subtitles: { kind: 'file', id: 'f1' } })
  })
})

describe('the trailer', () => {
  const LINK = 'https://video.example/watch?v=1'

  it('opens in the browser, and nothing plays in the app', async () => {
    const view = mount({ 'mediaLibrary.getItemDetails': details({ trailerUrl: LINK }) })
    fireEvent.click(await view.findByTestId('media-trailer'))
    expect(Linking.opened).toEqual([LINK])
    expect(fakeHost.navCalls.filter((call) => call.method === 'push')).toEqual([])
  })

  it('is not offered without a web link, nor for a film already begun', async () => {
    const none = mount({ 'mediaLibrary.getItemDetails': details({ trailerUrl: 'javascript:1' }) })
    await none.findByText('12+')
    expect(none.queryByTestId('media-trailer')).toBeNull()
    none.unmount()
    const begun = mount({
      'mediaLibrary.getItemDetails': details({ trailerUrl: LINK }),
      'mediaLibrary.getProgress': LEFT,
    })
    await begun.findByText('Resume at 10:00')
    await begun.findByText('12+')
    expect(begun.queryByTestId('media-trailer')).toBeNull()
  })
})

describe('the film page on a computer', () => {
  beforeEach(() => {
    Platform.OS = 'web'
    windowSize.width = 1440
  })
  const summary = (id: string): Wire => ({
    id,
    kind: 'movie',
    title: `Film ${id}`,
    year: 1999,
    posterPath: null,
    addedAt: 1,
  })
  const browse =
    (ids: readonly string[], asked: Wire[] = []): HubAnswer =>
    (input: Wire) => {
      asked.push(input)
      return {
        items: ids.map(summary),
        nextCursor: null,
        total: ids.length,
        sectionTotal: 9,
        facets: { states: [], genres: [], decades: [] },
        letters: [],
        person: null,
      }
    }

  it('has the poster beside it, the genres as pills, who directed it and films of the genre', async () => {
    const asked: Wire[] = []
    const view = mount({ 'mediaLibrary.browse': browse(['m1', 'm2'], asked) })
    expect(await view.findByTestId('media-title-poster')).toBeTruthy()
    await waitFor(() => expect(view.getByTestId('media-genres').textContent).toBe('DramaMystery'))
    expect(view.getByTestId('media-facts').textContent).toContain('Directed byIlde Rovasio')
    const same = await view.findByTestId('media-same-genre')
    // the film itself is not one of the others
    expect(within(same).queryByText('Film m1')).toBeNull()
    fireEvent.click(within(same).getByText('Film m2'))
    expect(fakeHost.navCalls).toContainEqual({ method: 'push', args: ['Movie', { id: 'm2' }] })
    expect(asked[0]).toMatchObject({ section: 'movies', filters: { genres: ['Drama'] } })
  })

  it('has no such shelf when the library holds no other film of the genre', async () => {
    const asked: Wire[] = []
    const view = mount({ 'mediaLibrary.browse': browse(['m1'], asked) })
    await waitFor(() => expect(asked).toHaveLength(1))
    await view.findByTestId('media-genres')
    expect(view.queryByTestId('media-same-genre')).toBeNull()
  })
})
