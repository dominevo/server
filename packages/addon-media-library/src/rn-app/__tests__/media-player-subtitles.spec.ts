// @vitest-environment jsdom
/**
 * The subtitles the app draws itself: read from what the hub serves, with the player's own captions
 * off meanwhile, and back on where the picture leaves our window.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, waitFor } from '@testing-library/react'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { forgetStartPicks, useStartTracksStore } from '../media-start-tracks.js'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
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
