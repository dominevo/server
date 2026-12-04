// @vitest-environment jsdom
/**
 * MediaMovieScreen, mounted against a fake host: the main button plays from the top or resumes at
 * the saved position and goes to the player; a movie the hub cannot open says so.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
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
