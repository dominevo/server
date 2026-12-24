// @vitest-environment jsdom
/**
 * Continuity between devices, through the hooks and screens (planning#1518): a position is signed
 * with this device, the person's preferences are the hub's (handed over once, never over a value
 * the hub holds), a hub without the methods is said so, and a title leaves "Continue watching".
 */
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react'
import { MediaHomeScreen } from '../MediaHomeScreen.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { MediaSettingsScreen } from '../MediaSettingsScreen.js'
import { isDeviceId, MEDIA_DEVICE_STORAGE_KEY } from '../media-continuity.js'
import { parseProgress } from '../media-model.js'
import { formatClock, resumePositionMs } from '../media-progress.js'
import { DEFAULT_MEDIA_PREFS, useMediaPrefsStore } from '../media-prefs-store.js'
import { useMediaProgressWriter } from '../use-media.js'
import { loadDeviceId, resetDeviceIdForTests, usePlaybackDeviceId } from '../use-playback-device.js'
import { HANDOVER_FLAG, HANDOVER_NAMESPACE, usePlaybackPrefs } from '../use-playback-prefs.js'
import AsyncStorage, { resetAsyncStorage } from './host-stubs/async-storage.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

function wrapper({ children }: { children: ReactNode }): ReactNode {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return createElement(QueryClientProvider, { client }, children)
}

const NO_PREFS = {
  autoplayNext: null,
  stillWatching: null,
  stillWatchingAfter: null,
  introSkip: null,
  audioLanguage: null,
  subtitleLanguage: null,
}
const ME = { 'auth.me': { id: 'u1' } }
const mutationsOf = (method: string) => fakeHost.mutations.filter((m) => m.method === method)
const flagKey = `${HANDOVER_NAMESPACE}/${HANDOVER_FLAG}`

beforeEach(() => {
  resetFakeHost()
  resetAsyncStorage()
  resetDeviceIdForTests()
  useMediaPrefsStore.setState({ ...DEFAULT_MEDIA_PREFS, hydrated: false })
})
afterEach(cleanup)

describe('a position is signed with this device', () => {
  it('mints an id once, keeps it, and sends it with the name the hub knows the phone by', async () => {
    fakeHost.deviceName = 'Kitchen phone'
    fakeHost.hub['mediaLibrary.setProgress'] = null
    const { result } = renderHook(
      () => ({ writer: useMediaProgressWriter(), id: usePlaybackDeviceId() }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.id).not.toBeNull())
    const id = result.current.id
    expect(isDeviceId(id)).toBe(true)
    expect(await AsyncStorage.getItem(MEDIA_DEVICE_STORAGE_KEY)).toBe(id)
    await act(async () => {
      await result.current.writer.write({ itemId: 'a', positionMs: 5, durationMs: 10 })
    })
    expect(mutationsOf('setProgress')[0]?.input).toMatchObject({
      itemId: 'a',
      device: { id, name: 'Kitchen phone' },
    })
    // the same device after a restart is the same device
    resetDeviceIdForTests()
    const again = renderHook(() => usePlaybackDeviceId(), { wrapper })
    await waitFor(() => expect(again.result.current).toBe(id))
  })

  it('a shell that gives no device name sends none (never an id in its place)', async () => {
    fakeHost.hub['mediaLibrary.setProgress'] = null
    const { result } = renderHook(
      () => ({ writer: useMediaProgressWriter(), id: usePlaybackDeviceId() }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.id).not.toBeNull())
    await act(async () => {
      await result.current.writer.write({ itemId: 'a', positionMs: 5, durationMs: 10 })
    })
    expect(mutationsOf('setProgress')[0]?.input).toMatchObject({
      device: { id: result.current.id, name: null },
    })
  })
})

describe("the person's playback preferences", () => {
  it('are the hub\'s, not the device\'s, once the hub answers', async () => {
    Object.assign(fakeHost.hub, ME, {
      'mediaLibrary.getPlaybackPrefs': { ...NO_PREFS, audioLanguage: 'it', autoplayNext: false },
    })
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('hub'))
    expect(result.current.values).toMatchObject({ audioLanguage: 'it', autoplayNext: false })
  })

  it('hand the device\'s changed values to the hub once, only where the hub holds nothing', async () => {
    await AsyncStorage.setItem(
      'viewer-media-prefs-v1',
      JSON.stringify({ subtitleLanguage: 'en', introSkipByUser: { u1: 'auto', u2: 'off' } }),
    )
    Object.assign(fakeHost.hub, ME, {
      'mediaLibrary.getPlaybackPrefs': NO_PREFS,
      'mediaLibrary.setPlaybackPrefs': { ...NO_PREFS, subtitleLanguage: 'en', introSkip: 'auto' },
    })
    const first = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(first.result.current.source).toBe('hub'))
    expect(mutationsOf('setPlaybackPrefs')).toEqual([
      {
        method: 'setPlaybackPrefs',
        input: { values: { subtitleLanguage: 'en', introSkip: 'auto' }, onlyUnset: true },
      },
    ])
    expect(first.result.current.values).toMatchObject({ subtitleLanguage: 'en', introSkip: 'auto' })
    expect(fakeHost.kitStorage.has(flagKey)).toBe(true)
    // a second open (a fresh cache) hands nothing over again
    const second = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(second.result.current.source).toBe('hub'))
    expect(mutationsOf('setPlaybackPrefs')).toHaveLength(1)
  })

  it('a device with nothing changed writes nothing, and is not asked again', async () => {
    Object.assign(fakeHost.hub, ME, { 'mediaLibrary.getPlaybackPrefs': NO_PREFS })
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('hub'))
    expect(fakeHost.mutations).toEqual([])
    expect(fakeHost.kitStorage.has(flagKey)).toBe(true)
  })

  it('a change is written to the hub, shown at once, and put back when the hub refuses', async () => {
    Object.assign(fakeHost.hub, ME, { 'mediaLibrary.getPlaybackPrefs': NO_PREFS })
    fakeHost.kitStorage.set(flagKey, '1')
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('hub'))
    fakeHost.hub['mediaLibrary.setPlaybackPrefs'] = { ...NO_PREFS, autoplayNext: false }
    act(() => result.current.set({ autoplayNext: false }))
    expect(mutationsOf('setPlaybackPrefs')[0]?.input).toEqual({ values: { autoplayNext: false } })
    await waitFor(() => expect(result.current.values.autoplayNext).toBe(false))
    fakeHost.hub['mediaLibrary.setPlaybackPrefs'] = () => {
      throw new Error('refused')
    }
    act(() => result.current.set({ audioLanguage: 'it' }))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(result.current.values.audioLanguage).toBe('')
    // nothing of it reached this device's own store
    expect(useMediaPrefsStore.getState().autoplayNext).toBe(true)
  })

  it('a hub without the methods: this device keeps them, as before, and nothing is sent', async () => {
    Object.assign(fakeHost.hub, ME)
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('device'))
    act(() => result.current.set({ autoplayNext: false, introSkip: 'off' }))
    await waitFor(() => expect(result.current.values.autoplayNext).toBe(false))
    expect(result.current.values.introSkip).toBe('off')
    expect(useMediaPrefsStore.getState().introSkipByUser).toEqual({ u1: 'off' })
    expect(fakeHost.mutations).toEqual([])
    expect(fakeHost.kitStorage.has(flagKey)).toBe(false)
  })
})

describe('the Media settings screen', () => {
  it('says which settings apply everywhere and which stay on this device', async () => {
    const view = mountScreen(createElement(MediaSettingsScreen), {
      ...ME,
      'mediaLibrary.getPlaybackPrefs': NO_PREFS,
    })
    await view.findByText('Play the next episode automatically')
    expect(view.getByText(/Playback · on all your devices/)).toBeTruthy()
    expect(view.getByText(/Only on this (phone|computer)/)).toBeTruthy()
    expect(view.getByText('Subtitle size')).toBeTruthy()
    expect(view.getByText(/remembered for the whole series/)).toBeTruthy()
    expect(view.queryByTestId('media-settings-device-only')).toBeNull()
  })

  it('explains itself against a hub that keeps no per-person preferences', async () => {
    const view = mountScreen(createElement(MediaSettingsScreen), ME)
    await view.findByTestId('media-settings-device-only')
    expect(view.getByText('Play the next episode automatically')).toBeTruthy()
    expect(view.queryByText(/remembered for the whole series/)).toBeNull()
  })
})

const movie = {
  id: 'm1',
  kind: 'movie',
  title: 'Lighthouse',
  year: 2023,
  seriesId: null,
  addedAt: 1,
  durationMs: 6_000_000,
  playable: true,
  progress: null,
}
const left = (device: unknown) => ({
  itemId: 'm1',
  positionMs: 2_467_000,
  durationMs: 6_000_000,
  watched: false,
  updatedAt: 5,
  device,
})

/** The second the page's own resume button names: the card says the same one. */
const RESUME = formatClock(resumePositionMs(parseProgress(left(null)), movie.durationMs))

describe('"Paused on <device>" on the title page', () => {
  const mount = (device: unknown) =>
    mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': movie,
      'mediaLibrary.getProgress': left(device),
    })

  it('names the other device and the position, and "Continue here" opens the player', async () => {
    const view = mount({ id: 'other-device-0002', name: 'Living room tablet' })
    await view.findByText(`Paused on Living room tablet at ${RESUME}`)
    fireEvent.click(view.getByText('Continue here'))
    expect(fakeHost.navCalls).toContainEqual({ method: 'push', args: ['Play', { id: 'm1' }] })
  })

  it('says "another device" when the hub knows no name, never the id', async () => {
    const view = mount({ id: 'other-device-0002', name: null })
    await view.findByText(`Paused on another device at ${RESUME}`)
    expect(view.queryByText(/other-device-0002/)).toBeNull()
  })

  it('is not shown for a position left on this very device', async () => {
    await AsyncStorage.setItem(MEDIA_DEVICE_STORAGE_KEY, 'this-device-0001')
    const view = mount({ id: 'this-device-0001', name: 'Me' })
    await view.findByText(`Resume at ${RESUME}`)
    // once this device has read its own id (the other device's card shows by then, see above)
    await act(async () => {
      await loadDeviceId()
    })
    expect(view.queryByTestId('media-paused-on')).toBeNull()
  })

  it('is not shown for a position that names no device (an older app wrote it)', async () => {
    const view = mount(null)
    await view.findByText(`Resume at ${RESUME}`)
    await act(async () => {
      await loadDeviceId()
    })
    expect(view.queryByTestId('media-paused-on')).toBeNull()
  })
})

describe('"Remove from Continue watching"', () => {
  const row = [{ item: movie, progress: left(null), upNext: false }]
  const openMenu = async (hub: Record<string, unknown>) => {
    const view = mountScreen(createElement(MediaHomeScreen), {
      'mediaLibrary.listContinue': row,
      'mediaLibrary.listRecentlyAdded': [],
      ...hub,
    })
    const tile = await view.findByLabelText(/^Lighthouse,/)
    fireEvent.contextMenu(tile)
    fireEvent.click(await view.findByTestId('media-continue-remove'))
    return view
  }

  it('asks the hub to remove that title and takes it out of the row', async () => {
    const view = await openMenu({
      'mediaLibrary.dismissContinue': () => {
        fakeHost.hub['mediaLibrary.listContinue'] = []
        return { dismissed: true }
      },
    })
    expect(mutationsOf('dismissContinue')).toEqual([
      { method: 'dismissContinue', input: { itemId: 'm1' } },
    ])
    await waitFor(() => expect(view.queryByLabelText(/^Lighthouse,/)).toBeNull())
    expect(fakeHost.notices).toEqual([])
    expect(mutationsOf('markWatched')).toEqual([])
  })

  it('a hub without the method: the title stays and the person is told', async () => {
    const view = await openMenu({})
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    await view.findByLabelText(/^Lighthouse,/)
  })
})
