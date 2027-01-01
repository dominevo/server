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
import { resetCardMenuForTests } from '../media-card-menu.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { MediaSettingsScreen } from '../MediaSettingsScreen.js'
import { isDeviceId, MEDIA_DEVICE_STORAGE_KEY } from '../media-continuity.js'
import { parseProgress } from '../media-model.js'
import { formatClock, resumePositionMs } from '../media-progress.js'
import { DEFAULT_MEDIA_PREFS, useMediaPrefsStore } from '../media-prefs-store.js'
import { useMediaProgressWriter } from '../use-media.js'
import { loadDeviceId, resetDeviceIdForTests, usePlaybackDeviceId } from '../use-playback-device.js'
import {
  HANDOVER_FLAG,
  HANDOVER_NAMESPACE,
  LOOK_HANDOVER_FLAG,
  playbackPrefsKey,
  resetUnsentPlaybackPrefsForTests,
  usePlaybackPrefs,
} from '../use-playback-prefs.js'
import AsyncStorage, { resetAsyncStorage } from './host-stubs/async-storage.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'
import {
  accessibilityAction,
  accessibilityActionsOf,
  longPress,
} from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

function wrapper({ children }: { children: ReactNode }): ReactNode {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return createElement(QueryClientProvider, { client }, children)
}

/** A hub from before the looks: its answer has no `subtitleLook` at all. */
const NO_PREFS = {
  autoplayNext: null,
  stillWatching: null,
  stillWatchingAfter: null,
  introSkip: null,
  audioLanguage: null,
  subtitleLanguage: null,
}
const NO_LOOK = { ...NO_PREFS, subtitleLook: null }
const lookFlag = `${HANDOVER_NAMESPACE}/${LOOK_HANDOVER_FLAG}`
const oldSize = (): Promise<void> =>
  AsyncStorage.setItem('viewer-media-prefs-v1', JSON.stringify({ subtitleSize: 'large' }))
const LARGE = { ...DEFAULT_MEDIA_PREFS.subtitleLook, size: 135 }
const ME = { 'auth.me': { id: 'u1' } }
const mutationsOf = (method: string) => fakeHost.mutations.filter((m) => m.method === method)
const flagKey = `${HANDOVER_NAMESPACE}/${HANDOVER_FLAG}`
const refuse = (): never => {
  throw new Error('refused')
}
/** An answer the spec gives later. */
function deferred(): {
  readonly promise: Promise<unknown>
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
} {
  let resolve: (value: unknown) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  resetFakeHost()
  resetAsyncStorage()
  resetDeviceIdForTests()
  resetUnsentPlaybackPrefsForTests()
  resetCardMenuForTests()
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
      await result.current.writer.write({
        itemId: 'a',
        positionMs: 5,
        durationMs: 10,
        playing: true,
      })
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
      await result.current.writer.write({
        itemId: 'a',
        positionMs: 5,
        durationMs: 10,
        playing: true,
      })
    })
    expect(mutationsOf('setProgress')[0]?.input).toMatchObject({
      device: { id: result.current.id, name: null },
    })
  })
})

describe("the person's playback preferences", () => {
  it("are the hub's, not the device's, once the hub answers", async () => {
    Object.assign(fakeHost.hub, ME, {
      'mediaLibrary.getPlaybackPrefs': { ...NO_PREFS, audioLanguage: 'it', autoplayNext: false },
    })
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('hub'))
    expect(result.current.values).toMatchObject({ audioLanguage: 'it', autoplayNext: false })
  })

  it("hand the device's changed values to the hub once, only where the hub holds nothing", async () => {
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
    // the refused value did not stay on this device either
    expect(useMediaPrefsStore.getState().audioLanguage).toBe('')
  })

  it('a refused change leaves nothing on this device: its copy goes back to what is shown, where the hub holds nothing too', async () => {
    Object.assign(fakeHost.hub, ME, { 'mediaLibrary.getPlaybackPrefs': NO_PREFS })
    fakeHost.kitStorage.set(flagKey, '1')
    const write = deferred()
    fakeHost.hub['mediaLibrary.setPlaybackPrefs'] = () => write.promise
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('hub'))
    act(() => result.current.set({ audioLanguage: 'it' }))
    // while the change is shown, this device copies it
    await waitFor(() => expect(useMediaPrefsStore.getState().audioLanguage).toBe('it'))
    await act(async () => {
      write.reject(new Error('refused'))
      await write.promise.catch(() => undefined)
    })
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(result.current.values.audioLanguage).toBe('')
    expect(useMediaPrefsStore.getState().audioLanguage).toBe('')
    await waitFor(async () =>
      expect(
        JSON.parse((await AsyncStorage.getItem('viewer-media-prefs-v1')) ?? '{}'),
      ).toMatchObject({
        audioLanguage: '',
      }),
    )
  })

  it("a change kept while the hub had not answered, then refused: this device's copy goes back to what is shown", async () => {
    const read = deferred()
    Object.assign(fakeHost.hub, ME, {
      'mediaLibrary.getPlaybackPrefs': () => read.promise,
      'mediaLibrary.setPlaybackPrefs': refuse,
    })
    fakeHost.kitStorage.set(flagKey, '1')
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(useMediaPrefsStore.getState().hydrated).toBe(true))
    act(() => result.current.set({ audioLanguage: 'it', autoplayNext: false }))
    expect(useMediaPrefsStore.getState().audioLanguage).toBe('it')
    await act(async () => {
      read.resolve({ ...NO_PREFS, autoplayNext: true })
      await read.promise
    })
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(result.current.values).toMatchObject({ audioLanguage: '', autoplayNext: true })
    // the hub holds nothing for the language, and a value for autoplay: the device follows both
    expect(useMediaPrefsStore.getState()).toMatchObject({ audioLanguage: '', autoplayNext: true })
  })

  it('a change made before the stored values were read is stored on top of them, not over them', async () => {
    await AsyncStorage.setItem(
      'viewer-media-prefs-v1',
      JSON.stringify({ subtitleLanguage: 'en', subtitleSize: 'large', stillWatching: true }),
    )
    expect(useMediaPrefsStore.getState().hydrated).toBe(false)
    useMediaPrefsStore.getState().setPlayback({ autoplayNext: false }, 'u1')
    // shown at once
    expect(useMediaPrefsStore.getState().autoplayNext).toBe(false)
    await waitFor(() => expect(useMediaPrefsStore.getState().hydrated).toBe(true))
    await waitFor(async () =>
      expect(
        JSON.parse((await AsyncStorage.getItem('viewer-media-prefs-v1')) ?? '{}'),
      ).toMatchObject({
        autoplayNext: false,
        subtitleLanguage: 'en',
        subtitleLook: expect.objectContaining({ size: 135 }),
        stillWatching: true,
      }),
    )
    expect(useMediaPrefsStore.getState()).toMatchObject({
      autoplayNext: false,
      subtitleLanguage: 'en',
      subtitleLook: { size: 135 },
    })
  })

  it("one person's answer is never shown to the next person signed in on this device", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(playbackPrefsKey('u1'), { ...NO_PREFS, audioLanguage: 'it' })
    const read = deferred()
    Object.assign(fakeHost.hub, {
      'auth.me': { id: 'u2' },
      'mediaLibrary.getPlaybackPrefs': () => read.promise,
    })
    fakeHost.kitStorage.set(flagKey, '1')
    const { result } = renderHook(() => usePlaybackPrefs(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    })
    await waitFor(() => expect(client.getQueryState(playbackPrefsKey('u2'))).toBeDefined())
    expect(result.current.source).toBe('pending')
    expect(result.current.values.audioLanguage).toBe('')
    await act(async () => {
      read.resolve({ ...NO_PREFS, audioLanguage: 'fr' })
      await read.promise
    })
    await waitFor(() => expect(result.current.values.audioLanguage).toBe('fr'))
  })

  it('a first change that fails late puts back only its own field, not a later change', async () => {
    Object.assign(fakeHost.hub, ME, { 'mediaLibrary.getPlaybackPrefs': NO_PREFS })
    fakeHost.kitStorage.set(flagKey, '1')
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('hub'))
    const first = deferred()
    fakeHost.hub['mediaLibrary.setPlaybackPrefs'] = () => first.promise
    act(() => result.current.set({ autoplayNext: false }))
    fakeHost.hub['mediaLibrary.setPlaybackPrefs'] = { ...NO_PREFS, audioLanguage: 'it' }
    act(() => result.current.set({ audioLanguage: 'it' }))
    await waitFor(() => expect(mutationsOf('setPlaybackPrefs')).toHaveLength(2))
    expect(result.current.values).toMatchObject({ autoplayNext: false, audioLanguage: 'it' })
    await act(async () => {
      first.reject(new Error('refused'))
      await first.promise.catch(() => undefined)
    })
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(result.current.values).toMatchObject({ autoplayNext: true, audioLanguage: 'it' })
  })

  it('the same field changed twice: the failure of the first does not undo the second', async () => {
    Object.assign(fakeHost.hub, ME, { 'mediaLibrary.getPlaybackPrefs': NO_PREFS })
    fakeHost.kitStorage.set(flagKey, '1')
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('hub'))
    const first = deferred()
    const second = deferred()
    fakeHost.hub['mediaLibrary.setPlaybackPrefs'] = () => first.promise
    act(() => result.current.set({ audioLanguage: 'it' }))
    fakeHost.hub['mediaLibrary.setPlaybackPrefs'] = () => second.promise
    act(() => result.current.set({ audioLanguage: 'en' }))
    await act(async () => {
      first.reject(new Error('refused'))
      await first.promise.catch(() => undefined)
    })
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(result.current.values.audioLanguage).toBe('en')
  })

  it("a value read from the hub refreshes this device's copy, which is what plays when the hub is unreachable", async () => {
    Object.assign(fakeHost.hub, ME, {
      'mediaLibrary.getPlaybackPrefs': { ...NO_PREFS, audioLanguage: 'it', introSkip: 'auto' },
    })
    fakeHost.kitStorage.set(flagKey, '1')
    const online = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(online.result.current.source).toBe('hub'))
    await waitFor(() => expect(useMediaPrefsStore.getState().audioLanguage).toBe('it'))
    expect(useMediaPrefsStore.getState().introSkipByUser).toEqual({ u1: 'auto' })
    // a field the hub holds nothing for leaves the device's own value alone
    expect(useMediaPrefsStore.getState().autoplayNext).toBe(true)
    await waitFor(async () =>
      expect(
        JSON.parse((await AsyncStorage.getItem('viewer-media-prefs-v1')) ?? '{}'),
      ).toMatchObject({ audioLanguage: 'it' }),
    )
    online.unmount()
    // the next open cannot reach the hub: the player still gets the latest value
    fakeHost.hub['mediaLibrary.getPlaybackPrefs'] = refuse
    const offline = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(offline.result.current.source).toBe('failed'))
    expect(offline.result.current.values).toMatchObject({ audioLanguage: 'it', introSkip: 'auto' })
  })

  it("while the hub has not answered, the device's values are used and a change is kept, then sent", async () => {
    await AsyncStorage.setItem('viewer-media-prefs-v1', JSON.stringify({ subtitleLanguage: 'en' }))
    const read = deferred()
    Object.assign(fakeHost.hub, ME, {
      'mediaLibrary.getPlaybackPrefs': () => read.promise,
      'mediaLibrary.setPlaybackPrefs': { ...NO_PREFS, subtitleLanguage: 'en', autoplayNext: false },
    })
    fakeHost.kitStorage.set(flagKey, '1')
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.values.subtitleLanguage).toBe('en'))
    expect(result.current.source).toBe('pending')
    act(() => result.current.set({ autoplayNext: false }))
    await waitFor(() => expect(result.current.values.autoplayNext).toBe(false))
    expect(useMediaPrefsStore.getState().autoplayNext).toBe(false)
    expect(fakeHost.mutations).toEqual([])
    await act(async () => {
      read.resolve({ ...NO_PREFS, subtitleLanguage: 'en' })
      await read.promise
    })
    await waitFor(() => expect(result.current.source).toBe('hub'))
    expect(mutationsOf('setPlaybackPrefs')).toEqual([
      { method: 'setPlaybackPrefs', input: { values: { autoplayNext: false } } },
    ])
    expect(result.current.values).toMatchObject({ autoplayNext: false, subtitleLanguage: 'en' })
  })

  it('a hub that does not say who is signed in still gives the preferences', async () => {
    Object.assign(fakeHost.hub, {
      'auth.me': refuse,
      'mediaLibrary.getPlaybackPrefs': { ...NO_PREFS, audioLanguage: 'it' },
    })
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('hub'))
    expect(result.current.values.audioLanguage).toBe('it')
    // nothing is handed over while it is not known whose values this device holds
    expect(fakeHost.mutations).toEqual([])
    expect(fakeHost.kitStorage.has(flagKey)).toBe(false)
  })

  it("a read that failed: the device's values stay usable, and asking again brings the hub's and sends the change", async () => {
    Object.assign(fakeHost.hub, ME, { 'mediaLibrary.getPlaybackPrefs': refuse })
    fakeHost.kitStorage.set(flagKey, '1')
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(result.current.source).toBe('failed'))
    expect(result.current.values.autoplayNext).toBe(true)
    act(() => result.current.set({ autoplayNext: false }))
    await waitFor(() => expect(result.current.values.autoplayNext).toBe(false))
    expect(result.current.source).toBe('failed')
    Object.assign(fakeHost.hub, {
      'mediaLibrary.getPlaybackPrefs': { ...NO_PREFS, audioLanguage: 'it' },
      'mediaLibrary.setPlaybackPrefs': { ...NO_PREFS, audioLanguage: 'it', autoplayNext: false },
    })
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.source).toBe('hub'))
    expect(mutationsOf('setPlaybackPrefs')).toEqual([
      { method: 'setPlaybackPrefs', input: { values: { autoplayNext: false } } },
    ])
    expect(result.current.values).toMatchObject({ autoplayNext: false, audioLanguage: 'it' })
  })

  it('a refused hand-over hides nothing and is tried again at the next open', async () => {
    await AsyncStorage.setItem('viewer-media-prefs-v1', JSON.stringify({ subtitleLanguage: 'en' }))
    Object.assign(fakeHost.hub, ME, {
      'mediaLibrary.getPlaybackPrefs': { ...NO_PREFS, audioLanguage: 'it' },
      'mediaLibrary.setPlaybackPrefs': refuse,
    })
    const first = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(mutationsOf('setPlaybackPrefs')).toHaveLength(1))
    await waitFor(() => expect(first.result.current.source).toBe('hub'))
    expect(first.result.current.values.audioLanguage).toBe('it')
    expect(fakeHost.kitStorage.has(flagKey)).toBe(false)
    expect(fakeHost.notices).toEqual([])
    first.unmount()
    fakeHost.hub['mediaLibrary.setPlaybackPrefs'] = {
      ...NO_PREFS,
      audioLanguage: 'it',
      subtitleLanguage: 'en',
    }
    const second = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(fakeHost.kitStorage.has(flagKey)).toBe(true))
    expect(mutationsOf('setPlaybackPrefs')[1]?.input).toEqual({
      values: { subtitleLanguage: 'en' },
      onlyUnset: true,
    })
    await waitFor(() => expect(second.result.current.values.subtitleLanguage).toBe('en'))
    expect(second.result.current.source).toBe('hub')
  })

  it('a hub that does not know looks: the look stays on this device and is not marked handed over', async () => {
    await oldSize()
    Object.assign(fakeHost.hub, ME, { 'mediaLibrary.getPlaybackPrefs': NO_PREFS })
    const { result } = renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(fakeHost.kitStorage.has(flagKey)).toBe(true))
    expect(result.current.source).toBe('hub')
    expect(result.current.values.subtitleLook).toEqual(LARGE)
    act(() => result.current.set({ subtitleLook: { ...LARGE, colour: 'cyan' } }))
    await waitFor(() => expect(result.current.values.subtitleLook.colour).toBe('cyan'))
    expect(useMediaPrefsStore.getState().subtitleLook.colour).toBe('cyan')
    expect(fakeHost.mutations).toEqual([])
    expect(fakeHost.kitStorage.has(lookFlag)).toBe(false)
  })

  it('the old size is handed over by itself, also where the rest already was', async () => {
    await oldSize()
    await AsyncStorage.setItem(
      'viewer-media-prefs-v1',
      JSON.stringify({ subtitleSize: 'large', subtitleLanguage: 'en' }),
    )
    Object.assign(fakeHost.hub, ME, {
      'mediaLibrary.getPlaybackPrefs': NO_LOOK,
      'mediaLibrary.setPlaybackPrefs': { ...NO_LOOK, subtitleLook: LARGE },
    })
    fakeHost.kitStorage.set(flagKey, '1')
    renderHook(() => usePlaybackPrefs(), { wrapper })
    await waitFor(() => expect(fakeHost.kitStorage.has(lookFlag)).toBe(true))
    expect(mutationsOf('setPlaybackPrefs')).toEqual([
      { method: 'setPlaybackPrefs', input: { values: { subtitleLook: LARGE }, onlyUnset: true } },
    ])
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
  const rowsUsable = async (view: ReturnType<typeof mountScreen>): Promise<void> => {
    const toggle = view.getByRole('switch', { name: 'Play the next episode automatically' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(
        view
          .getByRole('switch', { name: 'Play the next episode automatically' })
          .getAttribute('aria-checked'),
      ).toBe('false'),
    )
    expect(view.getByText('Preferred audio language')).toBeTruthy()
    expect(view.getByText('Subtitle look')).toBeTruthy()
  }

  it('says that every playback setting applies everywhere, how the subtitles look included', async () => {
    const view = mountScreen(createElement(MediaSettingsScreen), {
      ...ME,
      'mediaLibrary.getPlaybackPrefs': NO_PREFS,
    })
    await view.findByText(/Playback · on all your devices/)
    expect(view.getByText('Play the next episode automatically')).toBeTruthy()
    expect(view.getByText('Subtitle look')).toBeTruthy()
    expect(view.queryByText(/Only on this/)).toBeNull()
    expect(view.queryByTestId('media-settings-device-only')).toBeNull()
    expect(view.queryByTestId('media-settings-pending')).toBeNull()
    expect(view.queryByTestId('media-settings-failed')).toBeNull()
  })

  it('against a hub that keeps no per-person preferences: says so, and does not claim "all your devices"', async () => {
    const view = mountScreen(createElement(MediaSettingsScreen), ME)
    await view.findByTestId('media-settings-device-only')
    expect(view.getByText('Play the next episode automatically')).toBeTruthy()
    expect(view.queryByText(/on all your devices/)).toBeNull()
    expect(view.getByText(/^Playback/)).toBeTruthy()
    expect(view.queryByText(/remembered for the whole series/)).toBeNull()
  })

  it('while the hub has not answered: every row is there and works, with one line that says whose values these are', async () => {
    const view = mountScreen(createElement(MediaSettingsScreen), {
      ...ME,
      'mediaLibrary.getPlaybackPrefs': () => new Promise(() => undefined),
    })
    await view.findByTestId('media-settings-pending')
    expect(view.queryByText(/on all your devices/)).toBeNull()
    expect(view.queryByTestId('media-settings-failed')).toBeNull()
    expect(view.queryByTestId('media-settings-retry')).toBeNull()
    await rowsUsable(view)
  })

  it('when the hub does not say who is signed in, the settings still show', async () => {
    const view = mountScreen(createElement(MediaSettingsScreen), {
      'auth.me': refuse,
      'mediaLibrary.getPlaybackPrefs': NO_PREFS,
    })
    await view.findByText(/Playback · on all your devices/)
    expect(view.queryByTestId('media-settings-pending')).toBeNull()
    await rowsUsable(view)
  })

  it("when the read failed: every row still works, and Retry brings the hub's values", async () => {
    const view = mountScreen(createElement(MediaSettingsScreen), {
      ...ME,
      'mediaLibrary.getPlaybackPrefs': refuse,
    })
    await view.findByTestId('media-settings-failed')
    expect(view.queryByText(/on all your devices/)).toBeNull()
    expect(view.queryByTestId('media-settings-pending')).toBeNull()
    await rowsUsable(view)
    Object.assign(fakeHost.hub, {
      'mediaLibrary.getPlaybackPrefs': NO_PREFS,
      'mediaLibrary.setPlaybackPrefs': { ...NO_PREFS, autoplayNext: false },
    })
    fireEvent.click(view.getByTestId('media-settings-retry'))
    await view.findByText(/Playback · on all your devices/)
    expect(view.queryByTestId('media-settings-failed')).toBeNull()
    // the change made meanwhile reached the hub and still shows
    expect(mutationsOf('setPlaybackPrefs')[0]?.input).toEqual({ values: { autoplayNext: false } })
    expect(
      view
        .getByRole('switch', { name: 'Play the next episode automatically' })
        .getAttribute('aria-checked'),
    ).toBe('false')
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

  it("names the other device, the position and when; the page's own resume button is the way to continue", async () => {
    const view = mount({ id: 'other-device-0002', name: 'Living room tablet' })
    await view.findByText(`Paused on Living room tablet at ${RESUME}`)
    expect(view.getByTestId('media-paused-on').textContent).toMatch(/today at|yesterday at|\d/)
    // the approved drawing: a note, no second button beside "Resume at"
    expect(view.queryByText('Continue here')).toBeNull()
    expect(view.getByText(`Resume at ${RESUME}`)).toBeTruthy()
  })

  it('reads "Playing on" while the other device is still reporting, with "Continue here"', async () => {
    const view = mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': movie,
      'mediaLibrary.getProgress': {
        ...left({ id: 'other-device-0002', name: 'Living room tablet' }),
        recent: true,
      },
    })
    await view.findByText(`Playing on Living room tablet · ${RESUME}`)
    expect(view.queryByText(/Paused on/)).toBeNull()
    fireEvent.click(view.getByText('Continue here'))
    expect(fakeHost.navCalls).toContainEqual({ method: 'push', args: ['Play', { id: 'm1' }] })
  })

  it('"Playing on another device" when the hub knows no name', async () => {
    const view = mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': movie,
      'mediaLibrary.getProgress': {
        ...left({ id: 'other-device-0002', name: null }),
        recent: true,
      },
    })
    await view.findByText(`Playing on another device · ${RESUME}`)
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
  const home = async (hub: Record<string, unknown> = {}) => {
    const view = mountScreen(createElement(MediaHomeScreen), {
      'mediaLibrary.listContinue': row,
      'mediaLibrary.listRecentlyAdded': [],
      ...hub,
    })
    return { view, tile: await view.findByLabelText(/^Lighthouse,/) }
  }
  const openMenu = async (hub: Record<string, unknown>) => {
    const { view, tile } = await home(hub)
    act(() => longPress(tile))
    fireEvent.click(await view.findByTestId('media-continue-remove'))
    return view
  }

  it("is reached without a touch screen: the secondary click or the menu key, and not the browser's own menu", async () => {
    const { view, tile } = await home()
    expect(view.queryByTestId('media-continue-remove')).toBeNull()
    // `fireEvent` answers false when the handler held the browser's default back
    expect(fireEvent.contextMenu(tile)).toBe(false)
    await view.findByTestId('media-continue-remove')
  })

  it('is reached by a screen reader: the card offers the menu as a named action', async () => {
    const { view, tile } = await home()
    expect(accessibilityActionsOf(tile)).toEqual([{ name: 'longpress', label: 'Options' }])
    act(() => accessibilityAction(tile, 'activate'))
    expect(view.queryByTestId('media-continue-remove')).toBeNull()
    act(() => accessibilityAction(tile, 'longpress'))
    await view.findByTestId('media-continue-remove')
  })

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
