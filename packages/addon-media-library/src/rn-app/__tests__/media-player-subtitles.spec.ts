// @vitest-environment jsdom
/**
 * The subtitles the app draws itself: read from what the hub serves, with the player's own captions
 * off meanwhile, and back on where the picture leaves our window.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { forgetStartPicks, useStartTracksStore } from '../media-start-tracks.js'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { backListeners, Platform, windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

const served = new Map<string, string>()
const asked: string[] = []

beforeEach(() => {
  served.clear()
  asked.length = 0
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    const body = served.get(url)
    return {
      ok: body !== undefined,
      status: body === undefined ? 404 : 200,
      text: async () => body,
    }
  })
})
afterEach(() => {
  cleanup()
  Platform.OS = 'ios'
  windowSize.width = 390
  windowSize.height = 844
  forgetStartPicks()
  vi.unstubAllGlobals()
})

const FILE_URL = 'https://hub.example/s/x'
const vtt = (line: string): string => `WEBVTT\n\n00:10:00.000 --> 00:10:20.000\n${line}\n`

const track = (index: number, kind: string, codec: string, language: string | null = null) => ({
  index,
  kind,
  codec,
  profile: null,
  language,
  channels: null,
  bitDepth: null,
  hdr: null,
  width: kind === 'video' ? 1920 : null,
  height: kind === 'video' ? 1080 : null,
  isDefault: false,
  isForced: false,
})
const film = (container: string) => ({
  id: 'm1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  durationMs: 6_000_000,
  playable: true,
  playPath: '/m/1',
  progress: null,
  externalSubtitles: [
    { id: 'x', language: 'en', forced: false, format: 'srt', label: 'x.srt', path: '/s/x' },
  ],
  file: {
    container,
    sizeBytes: 1,
    durationMs: 6_000_000,
    probed: true,
    streams: [track(0, 'video', 'h264'), track(1, 'audio', 'aac', 'eng')],
  },
})

function mount(item: unknown, hub: Record<string, HubAnswer> = {}) {
  return mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
    'mediaLibrary.getItem': item,
    'mediaLibrary.getProgress': {
      itemId: 'm1',
      positionMs: 605_000,
      durationMs: 6_000_000,
      watched: false,
      updatedAt: 5,
    },
    ...hub,
  })
}

const load = (textTracks: unknown[] = []): void =>
  act(() => fakeHost.video?.onLoad?.({ duration: 6000, audioTracks: [], textTracks }))
const at = (seconds: number): void =>
  act(() => fakeHost.video?.onProgress?.({ currentTime: seconds }))
const props = (): Record<string, unknown> => ({ ...fakeHost.video })
const selected = (): unknown => props()['selectedTextTrack']
const DISABLED = { type: 'disabled' }

describe('a subtitle file beside a film played as it is', () => {
  const open = async () => {
    useStartTracksStore.getState().pick('m1', { subtitles: { kind: 'file', id: 'x' } })
    const view = mount(film('mp4'))
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    at(605)
    return view
  }

  it('is drawn by the app, with the player’s own track off', async () => {
    served.set(FILE_URL, vtt('Back so soon?'))
    const view = await open()
    const drawn = await view.findByTestId('media-subtitle-overlay')
    expect(drawn.textContent).toContain('Back so soon?')
    expect(selected()).toEqual(DISABLED)
    // the file still travels with the source: the player shows it where ours cannot be seen
    expect(fakeHost.video?.source).toHaveProperty('textTracks')
  })

  it('is the player’s again in picture in picture and on AirPlay, and ours on the way back', async () => {
    served.set(FILE_URL, vtt('Back so soon?'))
    const view = await open()
    await view.findByTestId('media-subtitle-overlay')
    const theirs = { type: 'title', value: 'dominevo-ext:x' }
    const pip = (isActive: boolean): void =>
      act(() => fakeHost.video?.onPictureInPictureStatusChanged?.({ isActive }))
    const air = (isExternalPlaybackActive: boolean): void =>
      act(() =>
        (props()['onExternalPlaybackChange'] as (s: object) => void)({ isExternalPlaybackActive }),
      )
    for (const leave of [pip, air]) {
      leave(true)
      expect(selected()).toEqual(theirs)
      expect(view.queryByTestId('media-subtitle-overlay')).toBeNull()
      leave(false)
      expect(selected()).toEqual(DISABLED)
      expect(view.queryByTestId('media-subtitle-overlay')).not.toBeNull()
    }
  })

  it('stays the player’s when its text cannot be read', async () => {
    const view = await open()
    await waitFor(() => expect(asked).toContain(FILE_URL))
    await waitFor(() => expect(selected()).toEqual({ type: 'title', value: 'dominevo-ext:x' }))
    expect(view.queryByTestId('media-subtitle-overlay')).toBeNull()
  })
})

describe('a rendition of the hub’s stream', () => {
  const STREAM = 'https://hub.example/addon/media-transcode/stream/s1/'

  it('is read piece by piece from the stream and drawn by the app', async () => {
    served.set(
      `${STREAM}index.m3u8`,
      '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Italian",URI="sub0.m3u8"\n',
    )
    served.set(
      `${STREAM}sub0.m3u8`,
      `#EXTM3U\n${Array.from({ length: 100 }, (_, i) => `#EXTINF:60.000000,\nsub0-${String(i)}.vtt`).join('\n')}\n`,
    )
    served.set(`${STREAM}sub0-10.vtt`, vtt('Di già?'))
    const view = mount(film('mkv'), {
      'mediaLibrary.openStream': {
        delivery: 'stream',
        streamId: 's1',
        url: '/addon/media-transcode/stream/s1/index.m3u8',
        renewEveryMs: 60_000,
        cause: 'container',
        soundConverted: false,
        audioStream: 1,
        subtitles: [{ name: 'Italian', fileId: null, forced: false }],
      },
      'mediaLibrary.getPlaybackPrefs': { subtitleLanguage: 'it' },
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load([{ index: 0, title: 'Italian', language: 'it' }])
    at(605)
    const drawn = await view.findByTestId('media-subtitle-overlay')
    expect(drawn.textContent).toContain('Di già?')
    expect(selected()).toEqual(DISABLED)
    // only what is about to be shown is read, not the whole film
    expect(asked.filter((url) => url.endsWith('.vtt'))).toEqual([`${STREAM}sub0-10.vtt`])
  })
})

const STREAM_1 = 'https://hub.example/addon/media-transcode/stream/s1/'
const STREAM_2 = 'https://hub.example/addon/media-transcode/stream/s2/'
const opened = (streamId: string) => ({
  delivery: 'stream',
  streamId,
  url: `/addon/media-transcode/stream/${streamId}/index.m3u8`,
  renewEveryMs: 20,
  cause: 'container',
  soundConverted: false,
  audioStream: 1,
  subtitles: [{ name: 'Italian', fileId: null, forced: false }],
})
const ITALIAN = { index: 0, title: 'Italian', language: 'it' }

/** One rendition cut in one-minute pieces; `minute` is the one with a line in it. */
function serveStream(base: string, minute: number, body: string): void {
  served.set(
    `${base}index.m3u8`,
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Italian",URI="sub0.m3u8"\n',
  )
  served.set(
    `${base}sub0.m3u8`,
    `#EXTM3U\n${Array.from({ length: 100 }, (_, i) => `#EXTINF:60.000000,\nsub0-${String(i)}.vtt`).join('\n')}\n`,
  )
  served.set(`${base}sub0-${String(minute)}.vtt`, body)
}

const streamHub = (extra: Record<string, HubAnswer> = {}): Record<string, HubAnswer> => ({
  'mediaLibrary.openStream': opened('s1'),
  'mediaLibrary.renewStream': { state: 'running', endReason: null, waitingFor: null },
  'mediaLibrary.getPlaybackPrefs': { subtitleLanguage: 'it' },
  ...extra,
})

const openStream = async (hub: Record<string, HubAnswer> = {}) => {
  const view = mount(film('mkv'), streamHub(hub))
  await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
  load([ITALIAN])
  at(605)
  return view
}
const drawnText = (view: ReturnType<typeof mount>): string =>
  view.queryByTestId('media-subtitle-overlay')?.textContent ?? ''

describe('the rendition, as the picture moves', () => {
  it('follows a seek, reading the piece it lands in', async () => {
    serveStream(STREAM_1, 10, vtt('Di già?'))
    served.set(`${STREAM_1}sub0-50.vtt`, 'WEBVTT\n\n00:50:00.000 --> 00:50:20.000\nMuch later\n')
    const view = await openStream()
    await waitFor(() => expect(drawnText(view)).toContain('Di già?'))
    // the picture runs, then jumps
    at(606)
    at(3005)
    await waitFor(() => expect(drawnText(view)).toContain('Much later'))
  })

  it('is read again from a restarted stream, on its own time base', async () => {
    serveStream(STREAM_1, 10, vtt('before'))
    // the second stream's local zero is ten seconds into the film
    serveStream(
      STREAM_2,
      10,
      'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000\n\n00:09:50.000 --> 00:10:20.000\nafter\n',
    )
    let state = 'running'
    let turn = 0
    const view = await openStream({
      'mediaLibrary.openStream': () => opened(turn++ === 0 ? 's1' : 's2'),
      'mediaLibrary.renewStream': () => ({
        state,
        endReason: state === 'ended' ? 'idle' : null,
        waitingFor: null,
      }),
    })
    await waitFor(() => expect(drawnText(view)).toContain('before'))
    state = 'ended'
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(`${STREAM_2}index.m3u8`))
    state = 'running'
    load([ITALIAN])
    at(605)
    await waitFor(() => expect(drawnText(view)).toContain('after'))
    expect(drawnText(view)).not.toContain('before')
  })

  it('of the next episode is read from its own stream', async () => {
    serveStream(STREAM_1, 10, vtt('first episode'))
    serveStream(STREAM_2, 10, vtt('second episode'))
    let itemId = 'm1'
    let turn = 0
    const Player = () => createElement(MediaPlayerScreen, { itemId })
    const view = mountScreen(createElement(Player), {
      'mediaLibrary.getItem': film('mkv'),
      'mediaLibrary.getProgress': {
        itemId: 'm1',
        positionMs: 605_000,
        durationMs: 6_000_000,
        watched: false,
        updatedAt: 5,
      },
      ...streamHub({ 'mediaLibrary.openStream': () => opened(turn++ === 0 ? 's1' : 's2') }),
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load([ITALIAN])
    at(605)
    await waitFor(() => expect(drawnText(view)).toContain('first episode'))
    itemId = 'e2'
    view.again()
    await waitFor(() => expect(fakeHost.video?.source?.uri).toBe(`${STREAM_2}index.m3u8`))
    load([ITALIAN])
    at(605)
    await waitFor(() => expect(drawnText(view)).toContain('second episode'))
    expect(drawnText(view)).not.toContain('first episode')
  })

  it('is never called pictures, even beside a picture track of the same language', async () => {
    const item = film('mkv')
    item.file.streams.push(track(2, 'subtitle', 'hdmv_pgs_subtitle', 'it'))
    const view = mount(item, streamHub())
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load([ITALIAN])
    at(605)
    // its text cannot be read here: the device draws it, and that is what the sheet says
    await waitFor(() => expect(selected()).not.toEqual(DISABLED))
    fireEvent.click(await view.findByLabelText('Audio & subtitles'))
    fireEvent.click(view.getByTestId('media-track-look'))
    await view.findByTestId('media-subtitle-style-sheet')
    expect(view.queryByTestId('media-subtitle-drawn-by-pictures')).toBeNull()
  })
})

describe('the subtitles the phone draws itself', () => {
  const chosen = async () => {
    Platform.OS = 'android'
    useStartTracksStore.getState().pick('m1', { subtitles: { kind: 'file', id: 'x' } })
    const view = mount(film('mp4'), {
      'mediaLibrary.getPlaybackPrefs': {
        subtitleLook: {
          preset: 'classic',
          size: 135,
          colour: 'white',
          height: 8,
          outline: 'normal',
          background: 0,
        },
      },
    })
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    at(605)
    return view
  }

  it('are given the person’s size on Android, and the sheet says only that applies', async () => {
    const view = await chosen()
    await waitFor(() => expect(props()['subtitleStyle']).toEqual({ fontSize: 24 }))
    await waitFor(() => expect(selected()).not.toEqual(DISABLED))
    fireEvent.click(await view.findByLabelText('Audio & subtitles'))
    fireEvent.click(view.getByTestId('media-track-look'))
    const note = await view.findByTestId('media-subtitle-drawn-by-device')
    expect(note.textContent).toMatch(/only the size/)
  })

  it('are given no style on an iPhone', async () => {
    useStartTracksStore.getState().pick('m1', { subtitles: { kind: 'file', id: 'x' } })
    mount(film('mp4'))
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    expect(props()['subtitleStyle']).toBeUndefined()
  })
})

describe('the subtitle choices', () => {
  const open = async () => {
    const view = mount(film('mp4'))
    await waitFor(() => expect(fakeHost.video?.source).toBeDefined())
    load()
    fireEvent.click(await view.findByLabelText('Audio & subtitles'))
    fireEvent.click(view.getByTestId('media-track-look'))
    await view.findByTestId('media-subtitle-style-sheet')
    return view
  }

  it('leave the film undimmed on an upright window', async () => {
    const view = await open()
    const sheet = view.getByTestId('media-subtitle-style-sheet')
    expect(sheet.getAttribute('data-scrim')).toBe('transparent')
  })

  it('are closed by Android’s Back on a wide window, not the film', async () => {
    Platform.OS = 'android'
    windowSize.width = 844
    windowSize.height = 390
    const view = await open()
    let taken = false
    act(() => {
      taken = backListeners.at(-1)?.() ?? false
    })
    expect(taken).toBe(true)
    expect(view.queryByTestId('media-subtitle-style-sheet')).toBeNull()
    expect(backListeners).toHaveLength(0)
    expect(fakeHost.navCalls.some((call) => call.method === 'goBack')).toBe(false)
  })
})

describe('a film sent to a TV', () => {
  it('leaves nothing of its subtitles here', async () => {
    served.set(FILE_URL, vtt('Back so soon?'))
    useStartTracksStore.getState().pick('m1', { subtitles: { kind: 'file', id: 'x' } })
    const view = mount(film('mp4'), {
      'mediaCast.listTargets': [
        { deviceId: 1, name: 'Living room TV', state: 'idle', busy: false, sessionId: null },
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
    at(605)
    await view.findByTestId('media-subtitle-overlay')
    fireEvent.click(await view.findByTestId('media-player-cast'))
    fireEvent.click(await view.findByText('Play on Living room TV'))
    await waitFor(() => expect(view.queryByTestId('media-subtitle-overlay')).toBeNull())
  })
})
