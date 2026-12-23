// @vitest-environment jsdom
/**
 * The player's honest messages: a file this device never plays is refused before the picture opens,
 * with the reason and what does work; a file that should play, and fails, still offers Retry; the
 * badge reads the resolution; "from the beginning" really starts at zero.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, waitFor } from '@testing-library/react'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { parseMediaPath, playPath } from '../media-routes.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'
import { fireEvent } from '@testing-library/react'

afterEach(cleanup)

const stream = (kind: string, codec: string, height: number | null = null) => ({
  index: 0,
  kind,
  codec,
  profile: null,
  language: null,
  channels: null,
  bitDepth: null,
  hdr: null,
  width: null,
  height,
  isDefault: false,
  isForced: false,
})
const movie = (container: string, streams: readonly unknown[]) => ({
  id: 'm1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  playable: true,
  playPath: '/m/1',
  progress: null,
  file: { container, sizeBytes: 1, durationMs: 6_000_000, probed: true, streams },
})
const GOOD = movie('mp4', [stream('video', 'h264', 1080), stream('audio', 'aac')])
const progress = {
  itemId: 'm1',
  positionMs: 603_000,
  durationMs: 6_000_000,
  watched: false,
  updatedAt: 5,
}

describe('a file this device never plays (the stand-in host is an iPhone)', () => {
  it('is refused before the picture opens, naming the part and another device that plays it', async () => {
    const mkv = movie('mkv', [stream('video', 'h264', 1080), stream('audio', 'aac')])
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': mkv,
      'mediaLibrary.getProgress': null,
    })
    await view.findByText('This phone cannot play this movie')
    expect(
      view.getByText('The file is in a format this phone cannot open. The file itself is fine.'),
    ).toBeTruthy()
    expect(view.getByText('It plays on an Android phone or tablet.')).toBeTruthy()
    expect(view.queryByText('Retry')).toBeNull()
    expect(fakeHost.videoSources).toEqual([])
  })

  it('a file that should play and fails keeps the plain failure and Retry', async () => {
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': GOOD,
      'mediaLibrary.getProgress': null,
    })
    await waitFor(() => expect(fakeHost.videoSources.length).toBe(1))
    act(() => fakeHost.video?.onError?.(new Error('decode')))
    view.again()
    await view.findByText('Could not play this')
    expect(view.getByText('Retry')).toBeTruthy()
    expect(view.queryByText(/cannot open/)).toBeNull()
  })

  it('a failure on a format that depends on the device says the likely reason', async () => {
    const odd = movie('mp4', [stream('video', 'av1', 1080), stream('audio', 'aac')])
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': odd,
      'mediaLibrary.getProgress': null,
    })
    await waitFor(() => expect(fakeHost.videoSources.length).toBe(1))
    act(() => fakeHost.video?.onError?.(new Error('decode')))
    view.again()
    await view.findByText('The likely reason: the picture is in a format this phone cannot read.')
    expect(view.getByText('Retry')).toBeTruthy()
  })
})

describe('the badge', () => {
  it('reads the resolution, never "DIRECT"', async () => {
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': GOOD,
      'mediaLibrary.getProgress': null,
    })
    await view.findByText('1080p')
    expect(view.queryByText(/DIRECT/)).toBeNull()
  })
})

describe('from the beginning', () => {
  it('the path carries the start position and reads back', () => {
    expect(playPath('m1', 0)).toBe('/play/m1?at=0')
    expect(parseMediaPath('/play/m1?at=0')).toEqual({ name: 'Play', params: { id: 'm1', at: 0 } })
    expect(parseMediaPath('/play/m1?at=41000')).toEqual({
      name: 'Play',
      params: { id: 'm1', at: 41_000 },
    })
    expect(parseMediaPath('/play/m1?at=soon')).toEqual({ name: 'Play', params: { id: 'm1' } })
    expect(parseMediaPath('/play/m1')).toEqual({ name: 'Play', params: { id: 'm1' } })
  })

  it('sits beside Resume and opens the player at zero', async () => {
    const view = mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': GOOD,
      'mediaLibrary.getProgress': progress,
    })
    fireEvent.click(await view.findByText('From the beginning'))
    expect(fakeHost.navCalls).toContainEqual({
      method: 'push',
      args: ['Play', { id: 'm1', at: 0 }],
    })
  })

  it('is not offered when there is nothing to resume', async () => {
    const view = mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': GOOD,
      'mediaLibrary.getProgress': null,
    })
    await view.findByText('Play')
    expect(view.queryByText('From the beginning')).toBeNull()
  })
})
