// @vitest-environment jsdom
/**
 * MediaMovieScreen, mounted against a fake host: the main button plays from the top or resumes at
 * the saved position and goes to the player; a movie the hub cannot open says so.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { PROGRESS_REREAD_INTERVAL_MS } from '../../progress-cadence.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { formatClock, resumePositionMs } from '../media-progress.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const movie = {
  id: 'm1',
  kind: 'movie',
  title: 'Heat',
  year: 1995,
  addedAt: 1,
  durationMs: 10_200_000,
  playable: true,
  progress: null,
  overview: 'A crew and a cop.',
}
const mount = (hub: Record<string, unknown>) =>
  mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), hub)

/** The watched menu lives in the shell's bar: the screen declares it, the test presses the declaration. */
function pressDeclaredMenu(): void {
  const action = fakeHost.header?.actions?.find((a) => a.id === 'media-movie-menu')
  if (action === undefined) throw new Error('the movie page declared no menu action')
  action.onPress()
}

describe('MediaMovieScreen', () => {
  it('plays from the top and opens the player', async () => {
    const view = mount({ 'mediaLibrary.getItem': movie, 'mediaLibrary.getProgress': null })
    const play = await view.findByText('Play')
    expect(view.getByText('Heat')).toBeTruthy()
    fireEvent.click(play)
    expect(fakeHost.navCalls).toContainEqual({ method: 'push', args: ['Play', { id: 'm1' }] })
  })

  it('offers to resume at the saved position', async () => {
    const progress = {
      itemId: 'm1',
      positionMs: 603_000,
      durationMs: 10_200_000,
      watched: false,
      updatedAt: 5,
    }
    const view = mount({
      'mediaLibrary.getItem': { ...movie, progress },
      'mediaLibrary.getProgress': progress,
    })
    await view.findByText('Heat')
    await view.findByText('Resume at 10:00')
  })

  it('resumes at exactly the position the player starts from', async () => {
    const progress = {
      itemId: 'm1',
      positionMs: 603_000,
      durationMs: 10_200_000,
      watched: false,
      updatedAt: 5,
    }
    const view = mount({ 'mediaLibrary.getItem': movie, 'mediaLibrary.getProgress': progress })
    await view.findByText(`Resume at ${formatClock(resumePositionMs(progress, movie.durationMs))}`)
  })

  describe('a position that could not be read', () => {
    const left = {
      itemId: 'm1',
      positionMs: 603_000,
      durationMs: 10_200_000,
      watched: false,
      updatedAt: 5,
    }
    const refuse = () => Promise.reject(new Error('down'))
    const trailer = {
      'mediaLibrary.getItemDetails': {
        itemId: 'm1',
        genres: [],
        runtimeMinutes: null,
        certification: '12+',
        creators: [],
        directors: [],
        writers: [],
        cast: [],
        guestStars: [],
        trailerUrl: 'https://video.example/trailer',
      },
    }
    const TV = {
      'auth.me': { id: 'u1' },
      'mediaCast.listTargets': [
        { deviceId: 1, name: 'Living room TV', state: 'idle', busy: false, sessionId: null },
      ],
      'mediaCast.start': { ok: false, reason: 'receiver-unavailable' },
    }
    const openCast = async (): Promise<void> => {
      const declared = () => fakeHost.header?.actions?.find((a) => a.id === 'media-movie-cast')
      await waitFor(() => expect(declared()).toBeDefined())
      act(() => declared()?.onPress())
    }

    it('is not a film to begin: no Play and no trailer, but Retry', async () => {
      const view = mount({
        'mediaLibrary.getItem': movie,
        'mediaLibrary.getProgress': refuse,
        ...trailer,
      })
      const retry = await view.findByTestId('media-position-retry')
      await view.findByText('12+')
      expect(view.getByTestId('media-position-unknown').textContent).toBe(
        'Could not read where you left off',
      )
      expect(view.queryByText('Play')).toBeNull()
      expect(view.queryByTestId('media-trailer')).toBeNull()
      fakeHost.hub['mediaLibrary.getProgress'] = left
      fireEvent.click(retry)
      await view.findByText('Resume at 10:00')
      expect(view.queryByTestId('media-position-unknown')).toBeNull()
    })

    it('leaves "Start over", which is asked for on purpose', async () => {
      const view = mount({ 'mediaLibrary.getItem': movie, 'mediaLibrary.getProgress': refuse })
      fireEvent.click(await view.findByTestId('media-from-start'))
      expect(fakeHost.navCalls).toContainEqual({
        method: 'push',
        args: ['Play', { id: 'm1', at: 0 }],
      })
    })

    it('a film nobody began has Play and its trailer', async () => {
      const view = mount({
        'mediaLibrary.getItem': movie,
        'mediaLibrary.getProgress': null,
        ...trailer,
      })
      await view.findByText('Play')
      expect(await view.findByTestId('media-trailer')).toBeTruthy()
      expect(view.queryByTestId('media-position-retry')).toBeNull()
    })

    it('still says a film marked watched on its own row is watched', async () => {
      const view = mount({
        'mediaLibrary.getItem': { ...movie, progress: { ...left, watched: true } },
        'mediaLibrary.getProgress': refuse,
      })
      await view.findByTestId('media-position-retry')
      await waitFor(() => expect(fakeHost.header?.actions).toHaveLength(1))
      act(() => pressDeclaredMenu())
      await view.findByTestId('media-watch-unwatched')
    })

    it('is asked again when a TV is chosen, and the TV starts from the answer', async () => {
      const view = mount({
        'mediaLibrary.getItem': movie,
        'mediaLibrary.getProgress': refuse,
        ...TV,
      })
      await view.findByTestId('media-position-retry')
      await openCast()
      expect(await view.findByTestId('media-cast-position-unknown')).toBeTruthy()
      await view.findByTestId('media-position-retry')
      fireEvent.click(view.getByTestId('media-cast-start'))
      expect(fakeHost.mutations).toEqual([])
      fireEvent.click(view.getByTestId('media-cast-cancel'))
      fakeHost.hub['mediaLibrary.getProgress'] = left
      await openCast()
      await waitFor(() => expect(view.queryByTestId('media-cast-position-unknown')).toBeNull())
      fireEvent.click(await view.findByTestId('media-cast-start'))
      await waitFor(() =>
        expect(fakeHost.mutations[0]?.input).toMatchObject({ positionMs: 600_000 }),
      )
    })

    it('a re-read that fails keeps the last answer, on the page and for a TV', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setInterval', 'clearInterval'] })
      try {
        let asked = 0
        const view = mount({
          'mediaLibrary.getItem': movie,
          'mediaLibrary.getProgress': () => {
            asked += 1
            return asked === 1 ? left : refuse()
          },
          ...TV,
        })
        await view.findByText('Resume at 10:00')
        await act(async () => vi.advanceTimersByTime(PROGRESS_REREAD_INTERVAL_MS + 100))
        await waitFor(() => expect(asked).toBeGreaterThan(1))
        await act(() => new Promise((done) => setTimeout(done, 20)))
        expect(view.getByText('Resume at 10:00')).toBeTruthy()
        await openCast()
        fireEvent.click(await view.findByTestId('media-cast-start'))
        await waitFor(() =>
          expect(fakeHost.mutations[0]?.input).toMatchObject({ positionMs: 600_000 }),
        )
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('ignores the progress carried by the item and waits for the saved one', async () => {
    const stale = {
      itemId: 'm1',
      positionMs: 603_000,
      durationMs: 10_200_000,
      watched: false,
      updatedAt: 5,
    }
    const view = mount({
      'mediaLibrary.getItem': { ...movie, progress: stale },
      'mediaLibrary.getProgress': null,
    })
    await view.findByText('Play')
    expect(view.queryByText(/Resume at/)).toBeNull()
  })

  it('says a movie that cannot be played is not available', async () => {
    const view = mount({
      'mediaLibrary.getItem': { ...movie, playable: false },
      'mediaLibrary.getProgress': null,
    })
    await view.findByText('Not available')
    expect(view.queryByText('Play')).toBeNull()
  })

  it('shows the error state when the hub call throws', async () => {
    const view = mount({
      'mediaLibrary.getItem': () => {
        throw new Error('boom')
      },
    })
    await view.findByText('Could not open this movie')
  })

  it('says it could not open a movie the hub does not know', async () => {
    const view = mount({ 'mediaLibrary.getItem': null })
    await view.findByText('Could not open this movie')
  })

  it("opens the watched menu with the movie's own state", async () => {
    const unwatched = mount({ 'mediaLibrary.getItem': movie, 'mediaLibrary.getProgress': null })
    await unwatched.findByText('Play')
    await waitFor(() => expect(fakeHost.header?.actions).toHaveLength(1))
    pressDeclaredMenu()
    await unwatched.findByTestId('media-watch-watched')
    expect(unwatched.queryByTestId('media-watch-unwatched')).toBeNull()
    cleanup()
    const done = {
      itemId: 'm1',
      positionMs: 10_000_000,
      durationMs: 10_200_000,
      watched: true,
      updatedAt: 5,
    }
    const watched = mount({ 'mediaLibrary.getItem': movie, 'mediaLibrary.getProgress': done })
    await watched.findByText('Play')
    await waitFor(() => expect(fakeHost.header?.actions).toHaveLength(1))
    pressDeclaredMenu()
    await watched.findByTestId('media-watch-unwatched')
    expect(watched.queryByTestId('media-watch-watched')).toBeNull()
  })

  it('declares an overlay inner header with one stable menu action and draws no bar of its own', async () => {
    const view = mount({ 'mediaLibrary.getItem': movie, 'mediaLibrary.getProgress': null })
    await view.findByText('Play')
    await waitFor(() => expect(fakeHost.header?.actions).toHaveLength(1))
    expect(fakeHost.header).toMatchObject({ form: 'inner', overlay: true })
    expect(fakeHost.header?.title).toBeUndefined()
    expect(fakeHost.header?.actions?.map((a) => a.id)).toEqual(['media-movie-menu'])
    expect(fakeHost.header?.actions?.[0]?.icon).toBe('more')
    // the actions array keeps its identity across renders (the host compares by identity)
    view.again()
    view.again()
    const claimsWithMenu = fakeHost.claims.filter((c) => c.actions?.length === 1)
    expect(claimsWithMenu).toHaveLength(1)
    expect(view.queryByLabelText('Back')).toBeNull()
  })
})
