// @vitest-environment jsdom
/**
 * A film the device cannot take as it is, played as the hub's stream in the same player: asked by
 * itself, asked once after the file failed, renewed while open, closed on leaving, opened again
 * after a long pause. A file that plays is never asked about.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { forgetStartPicks, useStartTracksStore } from '../media-start-tracks.js'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { appStateListeners, Platform } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

// The app cannot read the text of a subtitle here, at once: these specs are about the player's own
// tracks, and no request leaves for the network.
beforeEach(() => {
  vi.stubGlobal('fetch', () => Promise.reject(new Error('no text here')))
})

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
  forgetStartPicks()
  Platform.OS = 'ios'
})

const stream = (index: number, kind: string, codec: string, language: string | null = null) => ({
  index,
  kind,
  codec,
  profile: null,
  language,
  channels: null,
  bitDepth: null,
  hdr: null,
  width: null,
  height: null,
  isDefault: false,
  isForced: false,
})
const film = (container: string, sounds = [stream(1, 'audio', 'aac', 'eng')]) => ({
  id: 'm1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  durationMs: 6_000_000,
  playable: true,
  playPath: '/m/1',
  progress: null,
  externalSubtitles: [
    {
      id: 'x',
      language: 'en',
      forced: false,
      format: 'srt',
      label: 'x.srt',
      path: '/s/x',
    },
  ],
  file: {
    container,
    sizeBytes: 1,
    durationMs: 6_000_000,
    probed: true,
    streams: [stream(0, 'video', 'h264'), ...sounds],
  },
})
const SAVED = {
  itemId: 'm1',
  positionMs: 603_000,
  durationMs: 6_000_000,
  watched: false,
  updatedAt: 5,
}

const opened = (streamId: string, extra: Record<string, unknown> = {}) => ({
  delivery: 'stream',
  streamId,
  url: `/addon/media-transcode/stream/${streamId}/index.m3u8`,
  renewEveryMs: 20,
  cause: 'container',
  soundConverted: false,
  audioStream: 1,
  ...extra,
})
const refused = (reason: string, slots: unknown = null) => ({
  delivery: 'refused',
  reason,
  cause: 'container',
  slots,
})
const RUNNING = { state: 'running', endReason: null, waitingFor: null }
const urlOf = (id: string): string =>
  `https://hub.example/addon/media-transcode/stream/${id}/index.m3u8`

function inTurn(...answers: unknown[]): HubAnswer {
  let turn = 0
  return () => answers[Math.min(turn++, answers.length - 1)]
}

function mount(item: unknown, hub: Record<string, HubAnswer> = {}) {
  return mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
    'mediaLibrary.getItem': item,
    'mediaLibrary.getProgress': SAVED,
    'mediaLibrary.openStream': opened('s1'),
    'mediaLibrary.renewStream': RUNNING,
    'mediaLibrary.closeStream': {
      state: 'ended',
      endReason: 'closed',
      waitingFor: null,
    },
    ...hub,
  })
}
const calls = (method: string) => fakeHost.mutations.filter((m) => m.method === method)
const fail = (): void => act(() => fakeHost.video?.onError?.(new Error('decode')))
const load = (): void =>
  act(() =>
    fakeHost.video?.onLoad?.({
      duration: 6000,
      audioTracks: [],
      textTracks: [],
    }),
  )
const at = (seconds: number): void =>
  act(() => fakeHost.video?.onProgress?.({ currentTime: seconds }))
const pause = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)))

describe('a file this iPhone never plays as it is', () => {
  it('asks for a stream by itself and plays it from the saved position, with no refusal', async () => {
    const view = mount(film('mkv'))
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(urlOf('s1')))
    expect(calls('openStream')).toHaveLength(1)
    expect(calls('openStream')[0]?.input).toMatchObject({
      itemId: 'm1',
      player: 'ios',
      positionMs: 600_000,
    })
    expect(calls('openStream')[0]?.input).not.toHaveProperty('failed')
    expect(calls('openStream')[0]?.input).not.toHaveProperty('audioStream')
    expect(fakeHost.video?.source?.startPosition).toBe(600_000)
    expect(fakeHost.videoSources).toEqual([urlOf('s1')])
    expect(view.queryByTestId('media-cannot-play')).toBeNull()
  })

  it('positions on the stream are the film’s own: a skip forward is written as such', async () => {
    mount(film('mkv'))
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    at(603)
    at(604)
    await waitFor(() =>
      expect(calls('setProgress')[0]?.input).toMatchObject({
        positionMs: 604_000,
      }),
    )
  })

  it('closes the stream on leaving', async () => {
    const view = mount(film('mkv'))
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    view.unmount()
    await waitFor(() => expect(calls('closeStream')[0]?.input).toEqual({ streamId: 's1' }))
  })

  it('renews while the player is open', async () => {
    mount(film('mkv'))
    await waitFor(() => expect(calls('renewStream').length).toBeGreaterThan(1))
    expect(calls('renewStream')[0]?.input).toEqual({ streamId: 's1' })
    expect(calls('openStream')).toHaveLength(1)
  })

  it('opens again at the position reached when the stream ended meanwhile', async () => {
    let state: unknown = RUNNING
    mount(film('mkv'), {
      'mediaLibrary.openStream': inTurn(opened('s1'), opened('s2')),
      'mediaLibrary.renewStream': () => state,
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    at(603)
    at(604)
    state = { state: 'ended', endReason: 'lease-expired', waitingFor: null }
    await waitFor(() => expect(calls('openStream')).toHaveLength(2))
    state = RUNNING
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(urlOf('s2')))
    expect(calls('openStream')[1]?.input).toMatchObject({
      positionMs: 604_000,
    })
    expect(fakeHost.video?.source?.startPosition).toBe(604_000)
  })

  it('does not open again and again when the new stream ends before it loaded', async () => {
    let state: unknown = RUNNING
    const view = mount(film('mkv'), {
      'mediaLibrary.renewStream': () => state,
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    state = { state: 'ended', endReason: null, waitingFor: null }
    await view.findByText('Could not play this')
    await pause(100)
    expect(calls('openStream')).toHaveLength(2)
  })

  it('says a running film was stopped for the cameras, and Retry asks again', async () => {
    let state: unknown = RUNNING
    const view = mount(film('mkv'), {
      'mediaLibrary.renewStream': () => state,
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    state = { state: 'ended', endReason: 'detection-busy', waitingFor: null }
    await view.findByText('Playback stopped')
    view.getByText(
      'The home server stopped converting it to keep up with the cameras. Try again in a while.',
    )
    state = RUNNING
    fireEvent.click(view.getByText('Retry'))
    await waitFor(() => expect(calls('openStream')).toHaveLength(2))
    await waitFor(() => expect(view.queryByTestId('media-cannot-play')).toBeNull())
  })

  it('asks with the sound track of the preferred language', async () => {
    mount(film('mkv', [stream(1, 'audio', 'aac', 'eng'), stream(2, 'audio', 'aac', 'ita')]), {
      'mediaLibrary.openStream': opened('s1', { audioStream: 2 }),
      'mediaLibrary.getPlaybackPrefs': { audioLanguage: 'it' },
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    expect(calls('openStream')[0]?.input).toMatchObject({ audioStream: 2 })
    await pause(50)
    expect(calls('openStream')).toHaveLength(1)
  })

  it('opens another stream when another sound track is picked', async () => {
    const view = mount(
      film('mkv', [stream(1, 'audio', 'aac', 'eng'), stream(2, 'audio', 'aac', 'ita')]),
      {
        'mediaLibrary.openStream': inTurn(opened('s1'), opened('s2', { audioStream: 2 })),
        'mediaLibrary.getPlaybackPrefs': { audioLanguage: 'en' },
      },
    )
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    fireEvent.click(view.getByLabelText('Audio & subtitles'))
    fireEvent.click(view.getByText('Italian'))
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(urlOf('s2')))
    expect(calls('openStream')[1]?.input).toMatchObject({ audioStream: 2 })
    await pause(50)
    expect(calls('openStream')).toHaveLength(2)
  })
})

describe('the subtitles of a stream', () => {
  const INSIDE = { name: 'Italian', fileId: null, forced: false }
  const ENGLISH = { name: 'English', fileId: null, forced: false }
  const BESIDE = { name: 'English (file)', fileId: 'x', forced: false }
  const LISTED = [
    { index: 0, title: 'Italian', language: 'it' },
    { index: 1, title: 'English', language: 'en' },
    { index: 2, title: 'English (file)', language: 'en' },
  ]
  const streaming = (streamId = 's1', subtitles = [INSIDE, ENGLISH, BESIDE]) =>
    opened(streamId, { subtitles })
  const loadWith = (textTracks: unknown[]): void =>
    act(() => fakeHost.video?.onLoad?.({ duration: 6000, audioTracks: [], textTracks }))
  const chosen = () => fakeHost.video?.selectedTextTrack
  const play = async (hub: Record<string, HubAnswer> = {}) => {
    const view = mount(film('mkv'), { 'mediaLibrary.openStream': streaming(), ...hub })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    loadWith(LISTED)
    return view
  }

  it('shows the preferred language, and loads no file beside the stream', async () => {
    await play({ 'mediaLibrary.getPlaybackPrefs': { subtitleLanguage: 'en' } })
    await waitFor(() => expect(chosen()).toEqual({ type: 'index', value: 1 }))
    expect(fakeHost.video?.source).not.toHaveProperty('textTracks')
  })

  it('keeps them off as the series remembers', async () => {
    await play({ 'mediaLibrary.getPlaybackPrefs': {} })
    await waitFor(() => expect(chosen()).toEqual({ type: 'disabled' }))
  })

  it('lists the renditions once each, a file marked as one, with no delay', async () => {
    const view = await play()
    fireEvent.click(view.getByLabelText('Audio & subtitles'))
    fireEvent.click(view.getByTestId('media-track-look'))
    view.getByText('Italian')
    view.getByText('English')
    view.getByText('English · File')
    expect(view.queryByText('Subtitle delay')).toBeNull()
    fireEvent.click(view.getByText('English · File'))
    await waitFor(() => expect(chosen()).toEqual({ type: 'index', value: 2 }))
    expect(calls('openStream')).toHaveLength(1)
  })

  it('a file picked on the title’s page is its rendition', async () => {
    useStartTracksStore.getState().pick('m1', { subtitles: { kind: 'file', id: 'x' } })
    await play()
    await waitFor(() => expect(chosen()).toEqual({ type: 'index', value: 2 }))
  })

  it('one found online is in the stream opened again where the picture was', async () => {
    const found = { name: 'Italian (file)', fileId: 'new', forced: false }
    const view = await play({
      'mediaLibrary.openStream': inTurn(
        streaming('s1', [ENGLISH]),
        streaming('s2', [ENGLISH, found]),
      ),
      'mediaLibrary.searchSubtitles': [
        { id: 'r7', fileId: 7, language: 'it', release: 'Found.WEB', downloadCount: 1 },
      ],
      'mediaLibrary.subtitleQuota': { configured: true, remaining: 5, resetAt: null },
      'mediaLibrary.fetchSubtitle': {
        ...{ id: 'new', language: 'it', forced: false, format: 'srt', label: 'it online' },
        path: '/s/new',
      },
    })
    at(603)
    at(604)
    fireEvent.click(view.getByLabelText('Audio & subtitles'))
    fireEvent.click(view.getByTestId('media-track-look'))
    fireEvent.click(view.getByTestId('media-subtitle-search-online'))
    fireEvent.click(await view.findByText('Found.WEB'))
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(urlOf('s2')))
    expect(calls('openStream')[1]?.input).toMatchObject({ positionMs: 604_000 })
    loadWith([
      { index: 0, title: 'English', language: 'en' },
      { index: 1, title: 'Italian (file)', language: 'it' },
    ])
    await waitFor(() => expect(chosen()).toEqual({ type: 'index', value: 1 }))
  })

  it('a pick of sound keeps the subtitles chosen on the title’s page', async () => {
    useStartTracksStore.getState().pick('m1', { subtitles: { kind: 'off' } })
    const two = [stream(1, 'audio', 'aac', 'eng'), stream(2, 'audio', 'aac', 'ita')]
    const view = mount(film('mkv', two), {
      'mediaLibrary.openStream': inTurn(streaming('s1'), streaming('s2')),
      'mediaLibrary.getPlaybackPrefs': { subtitleLanguage: 'en' },
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    loadWith(LISTED)
    await waitFor(() => expect(chosen()).toEqual({ type: 'disabled' }))
    fireEvent.click(view.getByLabelText('Audio & subtitles'))
    // The first of the two: the sound track; the other is the subtitles'.
    fireEvent.click(view.getAllByText('Italian')[0] ?? document.body)
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(urlOf('s2')))
    expect(calls('openStream')[1]?.input).toMatchObject({ audioStream: 2 })
    loadWith(LISTED)
    await pause(30)
    expect(chosen()).toEqual({ type: 'disabled' })
  })

  it('after the file failed, the tracks of the file are not taken for the stream’s', async () => {
    const view = mount(film('mp4'), {
      'mediaLibrary.openStream': streaming(),
      'mediaLibrary.getPlaybackPrefs': { subtitleLanguage: 'en' },
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    loadWith([{ index: 0, language: 'en' }])
    await waitFor(() => expect(chosen()).toEqual({ type: 'index', value: 0 }))
    fail()
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(urlOf('s1')))
    expect(chosen()).toEqual({ type: 'disabled' })
    loadWith(LISTED)
    await waitFor(() => expect(chosen()).toEqual({ type: 'index', value: 1 }))
    view.getByLabelText('Audio & subtitles')
  })
})

describe('the subtitle files of a stream in a browser', () => {
  const canPlay = HTMLMediaElement.prototype.canPlayType
  beforeEach(() => {
    Platform.OS = 'web'
    HTMLMediaElement.prototype.canPlayType = () => 'maybe'
  })
  afterEach(() => {
    HTMLMediaElement.prototype.canPlayType = canPlay
  })

  it('are loaded beside it as on direct play, at the positions of the film', async () => {
    useStartTracksStore.getState().pick('m1', { subtitles: { kind: 'file', id: 'x' } })
    // A page on another origin than the hub reads its files by signed links.
    const view = mount(film('avi'), {
      'mediaLibrary.getPlaybackLinks': {
        video: '/l/v',
        subtitles: { x: '/l/s/x' },
        expiresAt: Date.now() + 3_600_000,
      },
    })
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(urlOf('s1')))
    await waitFor(() =>
      expect(fakeHost.video?.source?.textTracks).toEqual([
        expect.objectContaining({ uri: 'https://hub.example/l/s/x' }),
      ]),
    )
    expect(fakeHost.video?.source?.startPosition).toBe(600_000)
    expect(fakeHost.video?.selectedTextTrack).toMatchObject({ value: 'dominevo-ext:x' })
    load()
    at(603)
    at(604)
    fireEvent.click(view.getByLabelText('Audio & subtitles'))
    fireEvent.click(view.getByTestId('media-track-look'))
    fireEvent.click(view.getByLabelText('Show subtitles 0.1 s later'))
    await waitFor(() =>
      expect(fakeHost.video?.source?.textTracks).toEqual([
        expect.objectContaining({ uri: 'https://hub.example/l/s/x?offsetMs=100' }),
      ]),
    )
    expect(fakeHost.video?.source?.startPosition).toBe(604_000)
    expect(calls('openStream')).toHaveLength(1)
  })
})

describe('a file that was tried as it is and failed', () => {
  it('a file that plays is never asked about', async () => {
    mount(film('mp4'))
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    await pause(50)
    expect(calls('openStream')).toEqual([])
    expect(calls('renewStream')).toEqual([])
    expect(fakeHost.videoSources).toEqual(['https://hub.example/m/1'])
  })

  it('asks once, saying what failed, and plays the stream', async () => {
    const view = mount(film('mp4'))
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    at(603)
    at(604)
    fail()
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(urlOf('s1')))
    expect(calls('openStream')[0]?.input).toMatchObject({
      failed: 'original',
      positionMs: 604_000,
    })
    expect(view.queryByTestId('media-cannot-play')).toBeNull()
    fail()
    await view.findByText('Could not play this')
    expect(calls('openStream')).toHaveLength(1)
    await waitFor(() => expect(calls('closeStream')).toHaveLength(1))
  })

  it.each([
    ['the hub says to play it as it is', { delivery: 'original' }],
    ['the hub does not answer', null],
  ])('shows the failure when %s', async (_, answer) => {
    const view = mount(film('mp4'), {
      'mediaLibrary.openStream': () => answer,
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    fail()
    await view.findByText('Could not play this')
    expect(calls('openStream')).toHaveLength(1)
    expect(fakeHost.videoSources).toEqual(['https://hub.example/m/1'])
  })
})

describe('a player error while the stream is being renewed', () => {
  it('ends on the failure page once the renewal says it converts', async () => {
    let answer: (state: unknown) => void = () => undefined
    const view = mount(film('mkv'), {
      'mediaLibrary.renewStream': () => new Promise((resolve) => (answer = resolve)),
    })
    await waitFor(() => expect(calls('renewStream')).toHaveLength(1))
    fail()
    act(() => answer(RUNNING))
    await view.findByText('Could not play this')
    await waitFor(() => expect(calls('closeStream')).toHaveLength(1))
  })
})

describe('a file that plays directly and stops for no fault of its own', () => {
  it.each([
    'converter-unavailable',
    'conversion-off',
    'converter-busy',
  ])('tells the failure, not the converter: %s', async (reason) => {
    const view = mount(film('mp4'), {
      'mediaLibrary.openStream': refused(reason),
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    fail()
    await view.findByText('Could not play this')
    expect(view.queryByText(/convert/i)).toBeNull()
  })
})

describe('a real refusal keeps the page, in plain words', () => {
  it.each([
    [
      refused('encoder-busy'),
      'The home server is already making as many smaller pictures as it can. Try again in a while, or watch in the original quality.',
    ],
    [
      refused('converter-unavailable'),
      'It needs converting, and the converter on the home server is not installed or is not answering.',
    ],
    [
      refused('converter-busy', { of: 'everybody', used: 2, limit: 2 }),
      'The home server is already converting as many videos as it can (2). Try again when one of them ends.',
    ],
    [
      refused('converter-busy', { of: 'person', own: 1, ownLimit: 1 }),
      'You already have as many videos converting as one person may (1). Close one of them and try again.',
    ],
    [
      refused('detection-busy'),
      'The home server is busy watching the cameras and is not converting now. Try again in a while.',
    ],
    [
      refused('access-unreadable'),
      'The home server could not check that you may watch this. Try again.',
    ],
    [
      refused('picture-conversion-needed'),
      'Playing it on this phone would need the picture converted, which the home server does not do.',
    ],
  ])('%j', async (answer, sentence) => {
    const view = mount(film('mkv'), { 'mediaLibrary.openStream': answer })
    await view.findByText(sentence)
    view.getByText('This phone cannot play this movie')
    view.getByText('Try anyway')
    expect(fakeHost.videoSources).toEqual([])
  })

  it('keeps the old words when the hub cannot say', async () => {
    const view = mount(film('mkv'), { 'mediaLibrary.openStream': () => null })
    await view.findByText(
      'The file is in a format this phone cannot open. The file itself is fine.',
    )
  })
})

describe('after the app was out of sight', () => {
  it('asks about the stream at once, and opens again one that fell asleep', async () => {
    let state: unknown = RUNNING
    mount(film('mkv'), {
      'mediaLibrary.openStream': inTurn(
        opened('s1', { renewEveryMs: 3_600_000 }),
        opened('s2', { renewEveryMs: 3_600_000 }),
      ),
      'mediaLibrary.renewStream': () => state,
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    state = {
      state: 'sleeping',
      endReason: null,
      waitingFor: 'converter-busy',
    }
    act(() => appStateListeners.forEach((listener) => listener('background')))
    act(() => appStateListeners.forEach((listener) => listener('active')))
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(urlOf('s2')))
  })
})

describe('a TV takes the title', () => {
  it('closes this device’s stream', async () => {
    const view = mount(film('mkv'), {
      'mediaCast.listTargets': [
        {
          deviceId: 1,
          name: 'Living room TV',
          state: 'idle',
          busy: false,
          sessionId: null,
        },
      ],
      'mediaCast.start': {
        ok: true,
        session: {
          sessionId: 'c1',
          itemId: 'm1',
          deviceId: 1,
          userId: 'u1',
          state: 'loading',
          positionMs: null,
          durationMs: null,
          startedAt: 1,
          updatedAt: 1,
        },
      },
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    fireEvent.click(await view.findByTestId('media-player-cast'))
    fireEvent.click(await view.findByText('Play on Living room TV'))
    await waitFor(() => expect(calls('closeStream')[0]?.input).toEqual({ streamId: 's1' }))
    // Nothing is renewed or opened again for a picture that left this device.
    const renewed = calls('renewStream').length
    await pause(100)
    expect(calls('renewStream')).toHaveLength(renewed)
    expect(calls('openStream')).toHaveLength(1)
  })
})
