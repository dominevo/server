// @vitest-environment jsdom
/**
 * "Play on a TV", mounted against a fake host: the sheet tells looking, could not look and none
 * apart; a TV that refuses the file says why in plain words; a busy TV asks before it is replaced;
 * the movie page offers the button only when the hub has the service, and says where it is playing;
 * the remote sends play, pause, seek and stop, and "Continue here" stops the TV and plays here.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Platform, windowSize } from './host-stubs/react-native.js'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { PROGRESS_CLAIM_LIFETIME_MS } from '../../progress-cadence.js'
import { CAST_REFUSALS } from '@dominevo/types'
import { MediaCastBar } from '../MediaCastBar.js'
import { MediaCastRemoteScreen } from '../MediaCastRemoteScreen.js'
import { MediaCastSheet } from '../MediaCastSheet.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { MediaSeriesScreen } from '../MediaSeriesScreen.js'
import { EN } from '../i18n/en.js'
import { IT } from '../i18n/it.js'
import { CAST_BAR_SPACE, CAST_BAR_WHERE_LINES } from '../media-bottom-inset.js'
import { castRefusalKey } from '../media-cast.js'
import { resumePositionMs } from '../media-progress.js'
import { TARGETS_REFRESH_MS } from '../use-media-cast.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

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
const ME = { 'auth.me': { id: 'u1' } }
function mountSheet(
  hub: Record<string, unknown>,
  positionMs: number | null = 0,
  tweak: (host: typeof fakeHost) => void = () => undefined,
) {
  const seen: SheetSeen = { started: [], remotes: [] }
  const view = mountScreen(
    createElement(MediaCastSheet, {
      request: { itemId: 'm1', title: 'The Ash Lighthouse', positionMs },
      onClose: () => undefined,
      onStarted: (s) => seen.started.push(s.sessionId),
      onOpenRemote: (id) => seen.remotes.push(id),
    }),
    { ...ME, ...hub },
    tweak,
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

  it('tells an administrator where a Chromecast is added when there is none', async () => {
    const { view } = mountSheet({ 'mediaCast.listTargets': [] }, 0, (host) => {
      host.isAdmin = true
    })
    expect((await view.findByTestId('media-cast-none')).textContent).toBe(
      'No TV to play on yet. Add your Chromecast in the admin panel, under Integrations.',
    )
  })

  it('tells anybody else to ask an administrator, and names no panel they cannot open', async () => {
    const { view } = mountSheet({ 'mediaCast.listTargets': [] })
    const none = (await view.findByTestId('media-cast-none')).textContent
    expect(none).toBe('No TV to play on yet. Ask an administrator to add the Chromecast.')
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

  it('answering NO to the replace question starts nothing', async () => {
    const { view, seen } = mountSheet(
      {
        'mediaCast.listTargets': [tv(2, 'Bedroom TV', { state: 'playing', busy: true })],
        'mediaCast.start': { ok: true, session: session({ deviceId: 2 }) },
      },
      0,
      (host) => {
        host.confirmAnswer = false
      },
    )
    fireEvent.click(await view.findByText('Play on Bedroom TV'))
    await waitFor(() => expect(fakeHost.confirms.length).toBe(1))
    await new Promise((done) => setTimeout(done, 20))
    expect(starts()).toEqual([])
    expect(seen.started).toEqual([])
  })

  it('a TV that plays without saying it is busy is still asked about before it is replaced', async () => {
    const { view } = mountSheet({
      'mediaCast.listTargets': [tv(2, 'Bedroom TV', { state: 'paused', busy: false })],
      'mediaCast.start': { ok: true, session: session({ deviceId: 2 }) },
    })
    fireEvent.click(await view.findByText('Play on Bedroom TV'))
    await waitFor(() => expect(starts().length).toBe(1))
    expect(fakeHost.confirms.length).toBe(1)
  })

  it("another person's playback on a TV is busy, never mine: the question, then a take-over", async () => {
    // an administrator is told about everyone's playback, so the TV carries its session id
    const { view, seen } = mountSheet({
      'mediaCast.listTargets': [
        tv(2, 'Bedroom TV', { state: 'playing', busy: true, sessionId: 's9' }),
      ],
      'mediaCast.list': [session({ sessionId: 's9', deviceId: 2, userId: 'someone-else' })],
      'mediaCast.start': { ok: true, session: session({ deviceId: 2 }) },
    })
    expect(await view.findByText(text('media.cast.row.busy'))).toBeTruthy()
    expect(view.queryByText(text('media.cast.openRemote'))).toBeNull()
    fireEvent.click(view.getByText('Play on Bedroom TV'))
    await waitFor(() => expect(seen.started).toEqual(['s1']))
    expect(seen.remotes).toEqual([])
    expect(fakeHost.confirms.length).toBe(1)
    expect(starts()[0]?.input).toMatchObject({ deviceId: 2, takeOver: true })
  })

  it('my own playback of this title on a TV opens its remote', async () => {
    const { view, seen } = mountSheet({
      'mediaCast.listTargets': [
        tv(1, 'Living room TV', { state: 'playing', busy: true, sessionId: 's1' }),
      ],
      'mediaCast.list': [session()],
    })
    fireEvent.click(await view.findByText(text('media.cast.openRemote')))
    expect(seen.remotes).toEqual(['s1'])
    expect(starts()).toEqual([])
  })

  it('my own playback of ANOTHER title is replaced after the question, not reopened', async () => {
    const { view, seen } = mountSheet({
      'mediaCast.listTargets': [
        tv(1, 'Living room TV', { state: 'playing', busy: true, sessionId: 's7' }),
      ],
      'mediaCast.list': [session({ sessionId: 's7', itemId: 'other' })],
      'mediaCast.start': { ok: true, session: session() },
    })
    expect(await view.findByText(text('media.cast.row.mine'))).toBeTruthy()
    fireEvent.click(view.getByText('Play on Living room TV'))
    await waitFor(() => expect(seen.started).toEqual(['s1']))
    expect(seen.remotes).toEqual([])
    expect(starts()[0]?.input).toMatchObject({ itemId: 'm1', takeOver: true })
  })

  it('the button is off while a start is on its way: two taps are one start', async () => {
    const { view } = mountSheet({
      'mediaCast.listTargets': [tv(1, 'Living room TV')],
      'mediaCast.start': () => new Promise(() => undefined),
    })
    await view.findByText('Play on Living room TV')
    const button = view.getByTestId('media-cast-start')
    fireEvent.click(button)
    await waitFor(() => expect(starts().length).toBe(1))
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(true))
    fireEvent.click(button)
    await new Promise((done) => setTimeout(done, 20))
    expect(starts().length).toBe(1)
  })

  it('a start position nobody knows yet is said and never sent as zero', async () => {
    const { view } = mountSheet({ 'mediaCast.listTargets': [tv(1, 'Living room TV')] }, null)
    expect(await view.findByTestId('media-cast-position-unknown')).toBeTruthy()
    fireEvent.click(view.getByTestId('media-cast-start'))
    await new Promise((done) => setTimeout(done, 20))
    expect(starts()).toEqual([])
  })

  it('does not ask the hub for TVs or playbacks while it is closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const asked: string[] = []
    mountScreen(
      createElement(MediaCastSheet, {
        request: null,
        onClose: () => undefined,
        onStarted: () => undefined,
        onOpenRemote: () => undefined,
      }),
      {
        ...ME,
        'mediaCast.listTargets': () => {
          asked.push('targets')
          return []
        },
        'mediaCast.list': () => {
          asked.push('sessions')
          return []
        },
      },
    )
    await new Promise((done) => setTimeout(done, 30))
    // well past the pace of an open sheet
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * TARGETS_REFRESH_MS)
    })
    expect(asked.filter((a) => a === 'sessions')).toEqual([])
    // the list of TVs is asked once (is the service there at all), never on a timer
    expect(asked.filter((a) => a === 'targets').length).toBeLessThanOrEqual(1)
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
  const base = { ...ME, 'mediaLibrary.getItem': movie, 'mediaLibrary.getProgress': null }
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
    // a second tap while the TV is being stopped does nothing more
    fireEvent.click(view.getByTestId('media-cast-continue'))
    // the page stays under the player: Back returns to it
    await waitFor(() =>
      expect(fakeHost.navCalls).toContainEqual({
        method: 'push',
        args: ['Play', { id: 'm1', at: 2_470_000 }],
      }),
    )
    expect(fakeHost.mutations.filter((m) => m.method === 'stop')).toEqual([
      { method: 'stop', input: { sessionId: 's1' } },
    ])
    expect(fakeHost.navCalls.filter((c) => c.method === 'push').length).toBe(1)
  })

  it('says "Paused on" the TV while the movie is paused there, in the line and its accessible name', async () => {
    const view = mount({
      'mediaCast.listTargets': [tv(1, 'Living room TV', { busy: true, sessionId: 's1' })],
      'mediaCast.list': [session({ state: 'paused' })],
    })
    const banner = await view.findByTestId('media-cast-banner')
    await waitFor(() => expect(banner.textContent).toContain('Paused on Living room TV · 41:07'))
    expect(banner.textContent).not.toContain('Playing on')
    expect(banner.querySelector('[aria-label^="Paused on Living room TV"]')).not.toBeNull()
  })

  it("another person's playback of this movie is not mine: no banner, no bar", async () => {
    const view = mount({
      'mediaCast.listTargets': [tv(1, 'Living room TV', { busy: true, sessionId: 's1' })],
      'mediaCast.list': [session({ userId: 'someone-else' })],
    })
    await view.findByText('Play')
    await new Promise((done) => setTimeout(done, 30))
    expect(view.queryByTestId('media-cast-banner')).toBeNull()
    expect(view.queryByTestId('media-cast-bar')).toBeNull()
  })

  it('"Continue here" with a position nobody knows opens the player without one', async () => {
    const view = mount({
      'mediaCast.listTargets': [tv(1, 'Living room TV', { busy: true, sessionId: 's1' })],
      'mediaCast.list': [session({ positionMs: null })],
      'mediaCast.stop': { ok: true, positionMs: null },
    })
    fireEvent.click(await view.findByTestId('media-cast-continue'))
    await waitFor(() =>
      expect(fakeHost.navCalls).toContainEqual({ method: 'push', args: ['Play', { id: 'm1' }] }),
    )
  })

  it('the TV is asked to start where the saved position is, and not before it answered', async () => {
    const view = mount({
      'mediaCast.listTargets': [tv(1, 'Living room TV')],
      'mediaCast.start': { ok: true, session: session() },
      'mediaLibrary.getProgress': {
        itemId: 'm1',
        positionMs: 603_000,
        durationMs: 6_000_000,
        watched: false,
        updatedAt: 5,
      },
    })
    // the same second the page's own Resume names (a few seconds before the saved one)
    await view.findByText('Resume at 10:00')
    await waitFor(() => expect(castAction()).toBeDefined())
    act(() => castAction()?.onPress())
    fireEvent.click(await view.findByText('Play on Living room TV'))
    await waitFor(() => expect(starts().length).toBe(1))
    expect(starts()[0]?.input).toEqual({ itemId: 'm1', deviceId: 1, positionMs: 600_000 })
  })

  it('a film nobody began is started from the top: "no position" is an answer', async () => {
    const view = mount({
      'mediaCast.listTargets': [tv(1, 'Living room TV')],
      'mediaCast.start': { ok: true, session: session() },
      'mediaLibrary.getProgress': null,
    })
    await waitFor(() => expect(castAction()).toBeDefined())
    await view.findByText('Play')
    act(() => castAction()?.onPress())
    fireEvent.click(await view.findByText('Play on Living room TV'))
    await waitFor(() => expect(starts().length).toBe(1))
    expect(starts()[0]?.input).toEqual({ itemId: 'm1', deviceId: 1, positionMs: 0 })
  })

  it('while the saved position has not answered, the sheet does not start at zero', async () => {
    const view = mount({
      'mediaCast.listTargets': [tv(1, 'Living room TV')],
      'mediaLibrary.getProgress': () => new Promise(() => undefined),
    })
    await waitFor(() => expect(castAction()).toBeDefined())
    act(() => castAction()?.onPress())
    expect(await view.findByTestId('media-cast-position-unknown')).toBeTruthy()
    fireEvent.click(view.getByTestId('media-cast-start'))
    await new Promise((done) => setTimeout(done, 20))
    expect(starts()).toEqual([])
  })

  it('on a computer "Play on" and the menu are buttons beside Play, not bar icons', async () => {
    Platform.OS = 'web'
    windowSize.width = 1440
    try {
      const view = mount({ 'mediaCast.listTargets': [tv(1, 'Living room TV')] })
      const button = await view.findByTestId('media-movie-cast-button')
      expect(button.textContent).toBe('Play on')
      expect(view.getByTestId('media-movie-menu-button')).toBeTruthy()
      expect(fakeHost.header?.actions ?? []).toEqual([])
      fireEvent.click(button)
      expect(await view.findByText('Play on Living room TV')).toBeTruthy()
    } finally {
      Platform.OS = 'ios'
      windowSize.width = 390
    }
  })
})

describe('the "Playing on" bar', () => {
  it('draws nothing while no playback is known', async () => {
    const view = mountScreen(createElement(MediaCastBar, {}), { ...ME, 'mediaCast.list': [] })
    await waitFor(() => expect(view.queryByTestId('media-cast-bar')).toBeNull())
  })

  it('names the TV and the title, pauses from the bar and opens the remote', async () => {
    const view = mountScreen(createElement(MediaCastBar, {}), {
      ...ME,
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

describe('the "Playing on" bar on a paused TV and a narrow phone', () => {
  const mount = (state: string) =>
    mountScreen(createElement(MediaCastBar, {}), {
      ...ME,
      'mediaCast.list': [session({ state })],
      'mediaCast.listTargets': [tv(1, 'Living room TV', { busy: true, sessionId: 's1' })],
      'mediaLibrary.getItem': movie,
    })

  it('says "Paused on" the TV, in its line and in its accessible name', async () => {
    const view = mount('paused')
    const bar = await view.findByTestId('media-cast-bar')
    await waitFor(() => expect(bar.textContent).toContain('Paused on Living room TV'))
    expect(bar.textContent).not.toContain('Playing on')
    expect(bar.getAttribute('aria-label')).toBe(
      `Paused on Living room TV. ${text('media.cast.openRemote')}`,
    )
  })

  it('says "Playing on" the TV while it plays, in its line and in its accessible name', async () => {
    const view = mount('playing')
    const bar = await view.findByTestId('media-cast-bar')
    await waitFor(() => expect(bar.textContent).toContain('Playing on Living room TV'))
    expect(bar.getAttribute('aria-label')).toBe(
      `Playing on Living room TV. ${text('media.cast.openRemote')}`,
    )
  })

  it('lets the line with the name of the TV take a second line instead of cutting it', async () => {
    const view = mount('playing')
    const where = await view.findByTestId('media-cast-bar-where')
    expect(where.getAttribute('data-lines')).toBe('2')
    expect(CAST_BAR_WHERE_LINES).toBe(2)
  })

  it('a page clears the bar at its tallest: one more line than the bar had', () => {
    expect(CAST_BAR_SPACE).toBe(88)
  })
})

describe('the series page under the bar', () => {
  const show = {
    id: 'sr1',
    kind: 'series',
    title: 'Harbour Lights',
    addedAt: 1,
    playable: false,
    progress: null,
  }
  const mount = (sessions: readonly unknown[]) =>
    mountScreen(createElement(MediaSeriesScreen, { seriesId: 'sr1' }), {
      ...ME,
      'mediaLibrary.getItem': show,
      'mediaLibrary.listSeasons': [
        { seasonNumber: 1, episodeCount: 5, watchedCount: 1, posterUrl: null },
      ],
      'mediaLibrary.listEpisodes': [],
      'mediaCast.list': sessions,
      'mediaCast.listTargets': [tv(1, 'Living room TV', { busy: true, sessionId: 's1' })],
    })
  const jumpBottom = async (view: ReturnType<typeof mount>): Promise<number> =>
    Number((await view.findByLabelText(text('media.series.next'))).getAttribute('data-bottom'))

  it('the jump button rises above the bar while another title plays on a TV', async () => {
    const free = mount([])
    const resting = await jumpBottom(free)
    cleanup()
    const casting = mount([session()])
    await casting.findByTestId('media-cast-bar')
    await waitFor(async () => expect(await jumpBottom(casting)).toBe(resting + CAST_BAR_SPACE))
  })
})

describe('the series page on a computer', () => {
  const show = { id: 'sr1', kind: 'series', title: 'Harbour Lights', addedAt: 1, playable: false }
  const first = {
    ...movie,
    id: 'e1',
    kind: 'episode',
    title: 'The Tide Table',
    seriesId: 'sr1',
    seasonNumber: 1,
    episodeNumber: 1,
  }
  const mount = (sessions: readonly unknown[], over: Record<string, unknown> = {}) =>
    mountScreen(createElement(MediaSeriesScreen, { seriesId: 'sr1' }), {
      ...ME,
      'mediaLibrary.getItem': show,
      'mediaLibrary.listSeasons': [
        { seasonNumber: 1, episodeCount: 1, watchedCount: 0, posterUrl: null },
      ],
      'mediaLibrary.listEpisodes': [first],
      'mediaLibrary.listContinue': [],
      'mediaCast.list': sessions,
      'mediaCast.listTargets': [tv(1, 'Living room TV')],
      ...over,
    })
  const onComputer = async (run: () => Promise<void>): Promise<void> => {
    Platform.OS = 'web'
    windowSize.width = 1440
    try {
      await run()
    } finally {
      Platform.OS = 'ios'
      windowSize.width = 390
    }
  }

  it('"Play on" and the menu are buttons beside Play, not bar icons, as on the movie page', () =>
    onComputer(async () => {
      const view = mount([])
      const button = await view.findByTestId('media-series-cast-button')
      expect(button.textContent).toBe('Play on')
      expect(view.getByTestId('media-series-menu-button')).toBeTruthy()
      expect(fakeHost.header?.actions ?? []).toEqual([])
      fireEvent.click(button)
      expect(await view.findByText('Play on Living room TV')).toBeTruthy()
    }))

  it('a phone keeps both in the bar', async () => {
    const view = mount([])
    await view.findByText('Harbour Lights')
    await waitFor(() =>
      expect(fakeHost.header?.actions?.map((a) => a.id)).toEqual([
        'media-series-cast',
        'media-series-menu',
      ]),
    )
    expect(view.queryByTestId('media-series-cast-button')).toBeNull()
  })

  it("while where the episode was left is not known, the list's own copy is never sent to a TV", () =>
    onComputer(async () => {
      const progress = {
        itemId: 'e1',
        positionMs: 2_400_000,
        durationMs: 6_000_000,
        watched: false,
        updatedAt: 1,
      }
      const view = mount([], {
        'mediaLibrary.listEpisodes': [{ ...first, progress }],
        'mediaLibrary.getProgress': () => Promise.reject(new Error('down')),
      })
      fireEvent.click(await view.findByTestId('media-series-cast-button'))
      expect(await view.findByTestId('media-cast-position-unknown')).toBeTruthy()
      fireEvent.click(view.getByTestId('media-cast-start'))
      await new Promise((done) => setTimeout(done, 20))
      expect(starts()).toEqual([])
    }))

  const left = (itemId: string, positionMs: number) => ({
    itemId,
    positionMs,
    durationMs: 6_000_000,
    watched: false,
    updatedAt: 1,
  })
  const answered = (): Promise<unknown> => act(() => new Promise((done) => setTimeout(done, 30)))

  it('an episode the old list calls not begun starts on the TV where the hub says it was left', () =>
    onComputer(async () => {
      const view = mount([], { 'mediaLibrary.getProgress': left('e1', 2_400_000) })
      expect(await view.findByText(/^Resume S01E01/)).toBeTruthy()
      fireEvent.click(view.getByTestId('media-series-cast-button'))
      fireEvent.click(await view.findByText('Play on Living room TV'))
      await waitFor(() => expect(starts().length).toBe(1))
      expect(starts()[0]?.input).toMatchObject({ itemId: 'e1', positionMs: 2_397_000 })
    }))

  it.each([
    ['has not answered', () => new Promise(() => undefined)],
    ['failed', () => Promise.reject(new Error('down'))],
  ])('nor is it sent at zero while the position %s', (_how, answer) =>
    onComputer(async () => {
      const view = mount([], { 'mediaLibrary.getProgress': answer })
      fireEvent.click(await view.findByTestId('media-series-cast-button'))
      expect(await view.findByTestId('media-cast-position-unknown')).toBeTruthy()
      fireEvent.click(view.getByTestId('media-cast-start'))
      await answered()
      expect(starts()).toEqual([])
    }))

  it('one the hub says was never begun starts on the TV from the top', () =>
    onComputer(async () => {
      const view = mount([], { 'mediaLibrary.getProgress': null })
      fireEvent.click(await view.findByTestId('media-series-cast-button'))
      await waitFor(() => expect(view.queryByTestId('media-cast-position-unknown')).toBeNull())
      fireEvent.click(await view.findByText('Play on Living room TV'))
      await waitFor(() => expect(starts().length).toBe(1))
      expect(starts()[0]?.input).toMatchObject({ itemId: 'e1', positionMs: 0 })
    }))

  it('an old answer that could not be read again is not where a TV starts', () =>
    onComputer(async () => {
      let refused = false
      const view = mount([], {
        'mediaLibrary.getProgress': () =>
          refused ? Promise.reject(new Error('down')) : left('e1', 2_400_000),
      })
      await view.findByText(/^Resume S01E01/)
      refused = true
      const later = Date.now() + PROGRESS_CLAIM_LIFETIME_MS
      const now = vi.spyOn(Date, 'now').mockImplementation(() => later)
      try {
        fireEvent.click(view.getByTestId('media-series-cast-button'))
        expect(await view.findByTestId('media-cast-position-unknown')).toBeTruthy()
        fireEvent.click(view.getByTestId('media-cast-start'))
        await answered()
        expect(starts()).toEqual([])
        // the page itself still says where it was left
        expect(view.getByText(/^Resume S01E01/)).toBeTruthy()
      } finally {
        now.mockRestore()
      }
    }))

  it('an open sheet never takes the position of another episode the page moved on to', () =>
    onComputer(async () => {
      let answer: (rows: readonly unknown[]) => void = () => undefined
      const second = { ...first, id: 'e2', episodeNumber: 2, progress: left('e2', 2_400_000) }
      const view = mount([], {
        'mediaLibrary.listEpisodes': [first, second].map((e) => ({ ...e, progress: null })),
        'mediaLibrary.listContinue': () =>
          new Promise((done) => {
            answer = done
          }),
        'mediaLibrary.getProgress': (input: Readonly<Record<string, unknown>>) =>
          input.itemId === 'e2' ? left('e2', 2_400_000) : null,
      })
      await view.findByText('Play S01E01')
      fireEvent.click(view.getByTestId('media-series-cast-button'))
      await view.findByText('Play on Living room TV')
      answer([{ item: second, progress: left('e2', 2_400_000), upNext: false }])
      await view.findByText(/^Resume S01E02/)
      await answered()
      fireEvent.click(view.getByTestId('media-cast-start'))
      await answered()
      expect(starts()).toEqual([])
    }))

  it('the list ends above the bar, so no episode row is read through it', () =>
    onComputer(async () => {
      const view = mount([session()])
      await view.findByTestId('media-cast-bar')
      const list = view.getByTestId('media-series-list')
      await waitFor(() =>
        expect(Number(list.getAttribute('data-margin-bottom'))).toBeGreaterThanOrEqual(
          CAST_BAR_SPACE,
        ),
      )
    }))

  it('no room is taken from the list while nothing plays on a TV', () =>
    onComputer(async () => {
      const view = mount([])
      await view.findByTestId('media-series-cast-button')
      expect(view.getByTestId('media-series-list').getAttribute('data-margin-bottom')).toBeNull()
    }))
})

describe('whose playback the bar shows', () => {
  it("never another person's, even for an administrator who is told about it", async () => {
    const view = mountScreen(createElement(MediaCastBar, {}), {
      ...ME,
      'mediaCast.list': [session({ userId: 'someone-else' })],
      'mediaCast.listTargets': [tv(1, 'Living room TV', { busy: true, sessionId: 's1' })],
      'mediaLibrary.getItem': movie,
    })
    await new Promise((done) => setTimeout(done, 40))
    expect(view.queryByTestId('media-cast-bar')).toBeNull()
  })

  it('nothing while who is signed in is not known', async () => {
    const view = mountScreen(createElement(MediaCastBar, {}), {
      'auth.me': () => new Promise(() => undefined),
      'mediaCast.list': [session()],
      'mediaLibrary.getItem': movie,
    })
    await new Promise((done) => setTimeout(done, 40))
    expect(view.queryByTestId('media-cast-bar')).toBeNull()
  })

  it('asks nothing while its page is under another one', async () => {
    let asked = 0
    mountScreen(
      createElement(MediaCastBar, {}),
      {
        ...ME,
        'mediaCast.list': () => {
          asked += 1
          return []
        },
      },
      (host) => {
        host.focused = false
      },
    )
    await new Promise((done) => setTimeout(done, 40))
    expect(asked).toBe(0)
  })
})

describe('a page under the player or the remote', () => {
  const counting = (hub: Record<string, unknown>) => {
    const seen = { asked: 0 }
    return {
      seen,
      hub: {
        ...ME,
        ...hub,
        'mediaCast.listTargets': [],
        'mediaCast.list': () => {
          seen.asked += 1
          return []
        },
      },
    }
  }
  const under = (host: typeof fakeHost): void => {
    host.focused = false
  }

  it('the movie page does not keep asking what plays on a TV', async () => {
    const { seen, hub } = counting({
      'mediaLibrary.getItem': movie,
      'mediaLibrary.getProgress': null,
    })
    const view = mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), hub, under)
    await view.findByText('Play')
    await new Promise((done) => setTimeout(done, 40))
    expect(seen.asked).toBe(0)
  })

  it('the series page does not keep asking what plays on a TV', async () => {
    const { seen, hub } = counting({
      'mediaLibrary.getItem': { ...movie, id: 'sr1', kind: 'series', title: 'Harbour Lights' },
      'mediaLibrary.listSeasons': [],
      'mediaLibrary.listEpisodes': [],
    })
    const view = mountScreen(createElement(MediaSeriesScreen, { seriesId: 'sr1' }), hub, under)
    await view.findByText('Harbour Lights')
    await new Promise((done) => setTimeout(done, 40))
    expect(seen.asked).toBe(0)
  })
})

describe('the remote', () => {
  const mount = (hub: Record<string, unknown>) =>
    mountScreen(createElement(MediaCastRemoteScreen, { sessionId: 's1' }), {
      ...ME,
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

  it('two taps on Stop are one stop and one way back', async () => {
    let release: (v: unknown) => void = () => undefined
    const view = mount({
      'mediaCast.get': session(),
      'mediaCast.stop': () =>
        new Promise((done) => {
          release = done
        }),
    })
    const stop = await view.findByTestId('media-cast-stop')
    fireEvent.click(stop)
    fireEvent.click(stop)
    await waitFor(() => expect(fakeHost.mutations.some((m) => m.method === 'stop')).toBe(true))
    release({ ok: true, positionMs: 1 })
    await waitFor(() => expect(fakeHost.navCalls.some((c) => c.method === 'goBack')).toBe(true))
    expect(fakeHost.mutations.filter((m) => m.method === 'stop').length).toBe(1)
    expect(fakeHost.navCalls.filter((c) => c.method === 'goBack').length).toBe(1)
  })

  const episode = {
    ...movie,
    id: 'e1',
    kind: 'episode',
    seriesId: 'sr',
    seasonNumber: 1,
    episodeNumber: 1,
  }
  const second = { ...episode, id: 'e2', episodeNumber: 2, title: 'Second' }
  const savedIn = (itemId: string, positionMs: number) => ({
    itemId,
    positionMs,
    durationMs: 6_000_000,
    watched: false,
    updatedAt: 5,
  })
  const onEpisode = (hub: Record<string, unknown>) =>
    mount({
      'mediaLibrary.getItem': episode,
      'mediaLibrary.listEpisodes': [episode, second],
      'mediaCast.get': session({ itemId: 'e1' }),
      'mediaCast.start': { ok: true, session: session({ sessionId: 's2', itemId: 'e2' }) },
      ...hub,
    })

  it('a half-watched next episode resumes on the TV where it was left, as the player would', async () => {
    const view = onEpisode({
      'mediaLibrary.getProgress': (input: Readonly<Record<string, unknown>>) =>
        input.itemId === 'e2' ? savedIn('e2', 1_803_000) : null,
    })
    const next = await view.findByTestId('media-cast-next')
    await waitFor(() => expect(next.hasAttribute('disabled')).toBe(false))
    fireEvent.click(next)
    await waitFor(() => expect(starts().length).toBe(1))
    expect(starts()[0]?.input).toEqual({
      itemId: 'e2',
      deviceId: 1,
      positionMs: resumePositionMs(savedIn('e2', 1_803_000), 6_000_000),
      takeOver: true,
    })
    expect(resumePositionMs(savedIn('e2', 1_803_000), 6_000_000)).toBeGreaterThan(0)
  })

  it('"Next episode" waits while where that episode was left is not known: nothing starts at zero', async () => {
    const view = onEpisode({
      'mediaLibrary.getProgress': (input: Readonly<Record<string, unknown>>) =>
        input.itemId === 'e2' ? new Promise(() => undefined) : null,
    })
    const next = await view.findByTestId('media-cast-next')
    expect(next.hasAttribute('disabled')).toBe(true)
    fireEvent.click(next)
    await new Promise((done) => setTimeout(done, 30))
    expect(starts()).toEqual([])
  })

  it('a next episode whose position could not be read is not sent; asked again, it resumes', async () => {
    const refuse = () => Promise.reject(new Error('down'))
    const view = onEpisode({ 'mediaLibrary.getProgress': refuse })
    const next = await view.findByTestId('media-cast-next')
    await waitFor(() => expect(next.hasAttribute('disabled')).toBe(false))
    fireEvent.click(next)
    await waitFor(() =>
      expect(fakeHost.notices.map((n) => n.title)).toEqual([text('media.cast.nextUnknown')]),
    )
    expect(starts()).toEqual([])
    fakeHost.hub['mediaLibrary.getProgress'] = savedIn('e2', 1_803_000)
    await waitFor(() => expect(next.hasAttribute('disabled')).toBe(false))
    fireEvent.click(next)
    await waitFor(() => expect(starts().length).toBe(1))
    expect(starts()[0]?.input).toMatchObject({ itemId: 'e2', positionMs: 1_800_000 })
  })

  it('the next episode starts on the same TV from its beginning and takes the remote', async () => {
    const view = onEpisode({ 'mediaLibrary.getProgress': null })
    const next = await view.findByTestId('media-cast-next')
    await waitFor(() => expect(next.hasAttribute('disabled')).toBe(false))
    fireEvent.click(next)
    fireEvent.click(next)
    await waitFor(() =>
      expect(fakeHost.navCalls).toContainEqual({ method: 'replace', args: ['Cast', { id: 's2' }] }),
    )
    expect(starts().map((m) => m.input)).toEqual([
      { itemId: 'e2', deviceId: 1, positionMs: 0, takeOver: true },
    ])
  })

  it('draws the ten on both skip arrows and a thumb where the title is', async () => {
    const view = mount({ 'mediaCast.get': session() })
    expect((await view.findByTestId('media-cast-back')).textContent).toBe('10')
    expect(view.getByTestId('media-cast-forward').textContent).toBe('10')
    expect(view.getByTestId('media-cast-thumb')).toBeTruthy()
  })

  it('a position the TV did not report draws no thumb and seeks nothing', async () => {
    const view = mount({ 'mediaCast.get': session({ positionMs: null }) })
    const back = await view.findByTestId('media-cast-back')
    expect(view.queryByTestId('media-cast-thumb')).toBeNull()
    fireEvent.click(back)
    await new Promise((done) => setTimeout(done, 20))
    expect(controls()).toEqual([])
  })

  it('"Continue here" with a position nobody knows opens the player without one', async () => {
    const view = mount({
      'mediaCast.get': session({ positionMs: null }),
      'mediaCast.stop': { ok: true, positionMs: null },
    })
    fireEvent.click(await view.findByTestId('media-cast-continue'))
    await waitFor(() =>
      expect(fakeHost.navCalls).toContainEqual({ method: 'replace', args: ['Play', { id: 'm1' }] }),
    )
  })

  it('offers play when the TV is paused', async () => {
    const view = mount({ 'mediaCast.get': session({ state: 'paused' }) })
    fireEvent.click(await view.findByTestId('media-cast-toggle'))
    await waitFor(() => expect(controls()).toEqual([{ sessionId: 's1', action: 'play' }]))
  })

  it('says "Paused on" the TV in its header while it is paused, "Playing on" while it plays', async () => {
    const paused = mount({ 'mediaCast.get': session({ state: 'paused' }) })
    const header = await paused.findByTestId('media-cast-remote')
    await waitFor(() => expect(header.textContent).toBe('Paused on Living room TV'))
    paused.unmount()
    const playing = mount({ 'mediaCast.get': session() })
    const again = await playing.findByTestId('media-cast-remote')
    await waitFor(() => expect(again.textContent).toBe('Playing on Living room TV'))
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

  it('a title that played to its end offers no "Continue here": there is no second to continue at', async () => {
    const view = mount({ 'mediaCast.get': session({ state: 'ended', endedReason: 'finished' }) })
    await view.findByText(text('media.cast.ended.finished'))
    expect(view.queryByTestId('media-cast-continue')).toBeNull()
    expect(view.queryByTestId('media-cast-hint')).toBeNull()
    expect(view.queryByTestId('media-cast-thumb')).toBeNull()
  })

  it('an ended playback has no seek thumb and does not say it stops the TV', async () => {
    const view = mount({ 'mediaCast.get': session({ state: 'ended', endedReason: 'stopped' }) })
    await view.findByText(text('media.cast.ended.stopped'))
    expect(view.queryByTestId('media-cast-thumb')).toBeNull()
    expect(view.getByTestId('media-cast-hint').textContent).toBe(
      text('media.cast.continueHintEnded'),
    )
    expect(text('media.cast.continueHintEnded')).not.toMatch(/stops/i)
    expect(IT.strings['media.cast.continueHintEnded']).not.toMatch(/ferma/i)
  })

  it('a running playback keeps the thumb and says "Continue here" stops the TV', async () => {
    const view = mount({ 'mediaCast.get': session() })
    expect(await view.findByTestId('media-cast-thumb')).toBeTruthy()
    expect(view.getByTestId('media-cast-hint').textContent).toBe(text('media.cast.continueHint'))
  })

  it('a playback the hub no longer knows is said to be over', async () => {
    const view = mount({ 'mediaCast.get': null })
    expect(await view.findByText(text('media.cast.gone'))).toBeTruthy()
  })
})
