// @vitest-environment jsdom
/**
 * "Play on a TV", mounted against a fake host: the sheet tells looking, could not look and none
 * apart; a TV that refuses the file says why in plain words; a busy TV asks before it is replaced;
 * the movie page offers the button only when the hub has the service, and says where it is playing;
 * the remote sends play, pause, seek and stop, and "Continue here" stops the TV and plays here.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { CAST_REFUSALS } from '@dominevo/types'
import { MediaCastBar } from '../MediaCastBar.js'
import { MediaCastRemoteScreen } from '../MediaCastRemoteScreen.js'
import { MediaCastSheet } from '../MediaCastSheet.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { EN } from '../i18n/en.js'
import { castRefusalKey } from '../media-cast.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const movie = {
  id: 'm1',
  kind: 'movie',
  title: 'The Ash Lighthouse',
  year: 2021,
  addedAt: 1,
  durationMs: 6_000_000,
  playable: true,
  progress: null,
}
const tv = (deviceId: number, name: string, over: Record<string, unknown> = {}) => ({
  deviceId,
  name,
  state: 'idle',
  busy: false,
  sessionId: null,
  ...over,
})
const session = (over: Record<string, unknown> = {}) => ({
  sessionId: 's1',
  itemId: 'm1',
  deviceId: 1,
  userId: 'u1',
  state: 'playing',
  positionMs: 2_467_000,
  durationMs: 6_000_000,
  startedAt: 10,
  endedReason: null,
  ...over,
})
const text = (key: string): string => EN.strings[key] ?? key

interface SheetSeen {
  started: string[]
  remotes: string[]
}
function mountSheet(hub: Record<string, unknown>) {
  const seen: SheetSeen = { started: [], remotes: [] }
  const view = mountScreen(
    createElement(MediaCastSheet, {
      request: { itemId: 'm1', title: 'The Ash Lighthouse', positionMs: 0 },
      onClose: () => undefined,
      onStarted: (s) => seen.started.push(s.sessionId),
      onOpenRemote: (id) => seen.remotes.push(id),
    }),
    hub,
  )
  return { view, seen }
}
const starts = () => fakeHost.mutations.filter((m) => m.method === 'start')

describe('the "Play on" sheet', () => {
  it('says it is still looking while the list has not answered, never "no TV"', async () => {
    const { view } = mountSheet({ 'mediaCast.listTargets': () => new Promise(() => undefined) })
    expect(await view.findByTestId('media-cast-searching')).toBeTruthy()
    expect(view.queryByTestId('media-cast-none')).toBeNull()
  })

  it('says it could not look when the ask failed, with a retry, never "no TV"', async () => {
    const { view } = mountSheet({
      'mediaCast.listTargets': () => {
        throw new Error('offline')
      },
    })
    expect(await view.findByTestId('media-cast-unknown')).toBeTruthy()
    expect(view.getByTestId('media-cast-retry')).toBeTruthy()
    expect(view.queryByTestId('media-cast-none')).toBeNull()
  })

  it('says none was found only when the hub answered an empty list', async () => {
    const { view } = mountSheet({ 'mediaCast.listTargets': [] })
    expect(await view.findByTestId('media-cast-none')).toBeTruthy()
  })

  it('shows each TV with its state in words and starts the chosen one', async () => {
    const { view, seen } = mountSheet({
      'mediaCast.listTargets': [
        tv(1, 'Living room TV'),
        tv(2, 'Bedroom TV', { state: 'playing', busy: true }),
        tv(3, 'Study TV', { state: 'unknown' }),
      ],
      'mediaCast.start': { ok: true, session: session() },
    })
    await view.findByText('Living room TV')
    expect(view.getByText('Free')).toBeTruthy()
    expect(view.getByText('Busy')).toBeTruthy()
    expect(view.getByText('Not reachable')).toBeTruthy()
    fireEvent.click(view.getByTestId('media-cast-target-1'))
    fireEvent.click(view.getByText('Play on Living room TV'))
    await waitFor(() => expect(seen.started).toEqual(['s1']))
    expect(starts()[0]?.input).toEqual({ itemId: 'm1', deviceId: 1, positionMs: 0 })
  })

  it.each(
    CAST_REFUSALS,
  )('a TV that refuses the file for "%s" says why and cannot be picked', async (reason) => {
    const { view, seen } = mountSheet({
      'mediaCast.listTargets': [tv(1, 'Living room TV')],
      'mediaCast.start': { ok: false, reason },
    })
    fireEvent.click(await view.findByText('Play on Living room TV'))
    expect(await view.findByText(text(castRefusalKey(reason)))).toBeTruthy()
    expect(view.getByText('Cannot play it')).toBeTruthy()
    expect(seen.started).toEqual([])
    expect(view.queryByText('Play on Living room TV')).toBeNull()
  })

  it('asks before it replaces what a busy TV is playing, then takes it over', async () => {
    const { view, seen } = mountSheet({
      'mediaCast.listTargets': [tv(2, 'Bedroom TV', { state: 'playing', busy: true })],
      'mediaCast.start': { ok: true, session: session({ deviceId: 2 }) },
    })
    fireEvent.click(await view.findByText('Play on Bedroom TV'))
    await waitFor(() => expect(seen.started).toEqual(['s1']))
    expect(fakeHost.confirms).toEqual([{ title: 'Replace what Bedroom TV is playing?' }])
    expect(starts()[0]?.input).toMatchObject({ deviceId: 2, takeOver: true })
  })

  it('a start the TV did not answer is a sentence, not a refusal of the file', async () => {
    const { view } = mountSheet({
      'mediaCast.listTargets': [tv(1, 'Living room TV')],
      'mediaCast.start': { ok: false, reason: 'receiver-unavailable' },
    })
    fireEvent.click(await view.findByText('Play on Living room TV'))
    expect((await view.findByTestId('media-cast-problem')).textContent).toBe(
      text('media.cast.refused.receiverUnavailable'),
    )
    expect(view.getByText('Free')).toBeTruthy()
  })
})

describe('the movie page', () => {
  const base = { 'mediaLibrary.getItem': movie, 'mediaLibrary.getProgress': null }
  const castAction = () => fakeHost.header?.actions?.find((a) => a.id === 'media-movie-cast')
  const mount = (hub: Record<string, unknown>) =>
    mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), { ...base, ...hub })

  it('offers "Play on" when the hub has the service', async () => {
    const view = mount({ 'mediaCast.listTargets': [tv(1, 'Living room TV')] })
    await view.findByText('Play')
    await waitFor(() => expect(castAction()?.label).toBe('Play on'))
  })

  it('offers nothing when the hub answered that it has no such service', async () => {
    const view = mount({})
    await view.findByText('Play')
    await waitFor(() => expect(fakeHost.header?.actions?.length).toBe(1))
    expect(castAction()).toBeUndefined()
  })

  it('says where the movie is playing, and "Continue here" stops the TV and plays here', async () => {
    const view = mount({
      'mediaCast.listTargets': [tv(1, 'Living room TV', { busy: true, sessionId: 's1' })],
      'mediaCast.list': [session()],
      'mediaCast.stop': { ok: true, positionMs: 2_470_000 },
    })
    const banner = await view.findByTestId('media-cast-banner')
    await waitFor(() => expect(banner.textContent).toContain('Playing on Living room TV · 41:07'))
    expect(view.queryByTestId('media-cast-bar')).toBeNull()
    fireEvent.click(view.getByTestId('media-cast-continue'))
    await waitFor(() =>
      expect(fakeHost.navCalls).toContainEqual({
        method: 'replace',
        args: ['Play', { id: 'm1', at: 2_470_000 }],
      }),
    )
    expect(fakeHost.mutations).toContainEqual({ method: 'stop', input: { sessionId: 's1' } })
  })
})

describe('the "Playing on" bar', () => {
  it('draws nothing while no playback is known', async () => {
    const view = mountScreen(createElement(MediaCastBar, {}), { 'mediaCast.list': [] })
    await waitFor(() => expect(view.queryByTestId('media-cast-bar')).toBeNull())
  })

  it('names the TV and the title, pauses from the bar and opens the remote', async () => {
    const view = mountScreen(createElement(MediaCastBar, {}), {
      'mediaCast.list': [session()],
      'mediaCast.listTargets': [tv(1, 'Living room TV', { busy: true, sessionId: 's1' })],
      'mediaLibrary.getItem': movie,
      'mediaCast.control': { ok: true },
    })
    const bar = await view.findByTestId('media-cast-bar')
    await waitFor(() => expect(bar.textContent).toContain('Playing on Living room TV'))
    await waitFor(() => expect(bar.textContent).toContain('The Ash Lighthouse · 41:07'))
    fireEvent.click(view.getByTestId('media-cast-bar-toggle'))
    await waitFor(() =>
      expect(fakeHost.mutations).toContainEqual({
        method: 'control',
        input: { sessionId: 's1', action: 'pause' },
      }),
    )
    fireEvent.click(bar)
    expect(fakeHost.navCalls).toContainEqual({ method: 'push', args: ['Cast', { id: 's1' }] })
  })
})

describe('the remote', () => {
  const mount = (hub: Record<string, unknown>) =>
    mountScreen(createElement(MediaCastRemoteScreen, { sessionId: 's1' }), {
      'mediaLibrary.getItem': movie,
      'mediaCast.listTargets': [tv(1, 'Living room TV', { busy: true, sessionId: 's1' })],
      'mediaCast.control': { ok: true },
      ...hub,
    })
  const controls = () =>
    fakeHost.mutations.filter((m) => m.method === 'control').map((m) => m.input)

  it('pauses, seeks ten seconds and stops', async () => {
    const view = mount({
      'mediaCast.get': session(),
      'mediaCast.stop': { ok: true, positionMs: 2_467_000 },
    })
    fireEvent.click(await view.findByTestId('media-cast-toggle'))
    fireEvent.click(view.getByTestId('media-cast-forward'))
    fireEvent.click(view.getByTestId('media-cast-back'))
    await waitFor(() =>
      expect(controls()).toEqual([
        { sessionId: 's1', action: 'pause' },
        { sessionId: 's1', action: 'seek', positionMs: 2_477_000 },
        { sessionId: 's1', action: 'seek', positionMs: 2_457_000 },
      ]),
    )
    fireEvent.click(view.getByTestId('media-cast-stop'))
    await waitFor(() => expect(fakeHost.navCalls.some((c) => c.method === 'goBack')).toBe(true))
  })

  it('offers play when the TV is paused', async () => {
    const view = mount({ 'mediaCast.get': session({ state: 'paused' }) })
    fireEvent.click(await view.findByTestId('media-cast-toggle'))
    await waitFor(() => expect(controls()).toEqual([{ sessionId: 's1', action: 'play' }]))
  })

  it('says a command the TV did not take', async () => {
    const view = mount({ 'mediaCast.get': session(), 'mediaCast.control': { ok: false } })
    fireEvent.click(await view.findByTestId('media-cast-toggle'))
    await waitFor(() =>
      expect(fakeHost.notices.map((n) => n.title)).toEqual([text('media.cast.controlFailed')]),
    )
  })

  it('says how a playback ended and keeps only "Continue here"', async () => {
    const view = mount({
      'mediaCast.get': session({ state: 'ended', endedReason: 'receiver-gone' }),
    })
    expect(await view.findByText(text('media.cast.ended.receiverGone'))).toBeTruthy()
    expect(view.queryByTestId('media-cast-toggle')).toBeNull()
    expect(view.queryByTestId('media-cast-stop')).toBeNull()
    fireEvent.click(view.getByTestId('media-cast-continue'))
    await waitFor(() =>
      expect(fakeHost.navCalls).toContainEqual({
        method: 'replace',
        args: ['Play', { id: 'm1', at: 2_467_000 }],
      }),
    )
    expect(fakeHost.mutations.some((m) => m.method === 'stop')).toBe(false)
  })

  it('a playback the hub no longer knows is said to be over', async () => {
    const view = mount({ 'mediaCast.get': null })
    expect(await view.findByText(text('media.cast.gone'))).toBeTruthy()
  })
})
