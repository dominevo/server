// @vitest-environment jsdom
/**
 * Every screen declares the shell's top bar (or the shell's immersive mode) and draws no bar, back
 * or title strip of its own: roots carry search and settings, details float over the hero, search
 * and settings carry a title, the player takes the whole screen.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, waitFor } from '@testing-library/react'
import { MediaBrowseRoot } from '../MediaBrowseRoot.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { MediaSearchScreen } from '../MediaSearchScreen.js'
import { MediaSeriesScreen } from '../MediaSeriesScreen.js'
import { MediaSettingsScreen } from '../MediaSettingsScreen.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const movie = {
  id: 'm1',
  kind: 'movie',
  title: 'Heat',
  year: 1995,
  addedAt: 1,
  durationMs: 6_000_000,
  playable: true,
  progress: null,
}
const series = {
  id: 's1',
  kind: 'series',
  title: 'Show',
  addedAt: 1,
  playable: false,
  progress: null,
}

describe('shell header declarations', () => {
  it('a section root is a root bar titled by the section with search and settings', async () => {
    for (const [section, title] of [
      ['home', 'Home'],
      ['series', 'Series'],
      ['movies', 'Movies'],
    ] as const) {
      cleanup()
      mountScreen(createElement(MediaBrowseRoot, { route: { params: { section } } }))
      await waitFor(() => expect(fakeHost.header).not.toBeNull())
      expect(fakeHost.header).toMatchObject({ form: 'root', title })
      expect(fakeHost.header?.actions?.map((a) => a.id)).toEqual(['media-search', 'media-settings'])
    }
  })

  it('the search action opens search, the settings action opens settings', async () => {
    mountScreen(createElement(MediaBrowseRoot, { route: { params: { section: 'home' } } }))
    await waitFor(() => expect(fakeHost.header).not.toBeNull())
    fakeHost.header?.actions?.[0]?.onPress()
    fakeHost.header?.actions?.[1]?.onPress()
    expect(fakeHost.navCalls.filter((c) => c.method === 'push').map((c) => c.args[0])).toEqual([
      'Search',
      'Settings',
    ])
  })

  it('a movie page has its menu in an overlay inner bar, a series page has it in the page', async () => {
    mountScreen(createElement(MediaMovieScreen, { movieId: 'm1' }), {
      'mediaLibrary.getItem': movie,
    })
    await waitFor(() => expect(fakeHost.header?.actions).toHaveLength(1))
    expect(fakeHost.header).toMatchObject({ form: 'inner', overlay: true })
    cleanup()
    mountScreen(createElement(MediaSeriesScreen, { seriesId: 's1' }), {
      'mediaLibrary.getItem': series,
      'mediaLibrary.listSeasons': [],
    })
    await waitFor(() => expect(fakeHost.header?.actions).toHaveLength(0))
    expect(fakeHost.header).toMatchObject({ form: 'inner', overlay: true })
  })

  it('search and settings are inner bars with their own title', async () => {
    mountScreen(createElement(MediaSearchScreen))
    await waitFor(() => expect(fakeHost.header).not.toBeNull())
    expect(fakeHost.header).toMatchObject({ form: 'inner', title: 'Search' })
    cleanup()
    mountScreen(createElement(MediaSettingsScreen))
    await waitFor(() => expect(fakeHost.header).not.toBeNull())
    expect(fakeHost.header).toMatchObject({ form: 'inner', title: 'Media settings' })
  })

  it('the player claims the shell immersive and releases it on unmount', async () => {
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': movie,
    })
    await waitFor(() => expect(fakeHost.immersive).toBe(true))
    view.unmount()
    expect(fakeHost.immersive).toBe(false)
  })

  it('a screen that is not focused (under another one in the stack) claims no bar', async () => {
    mountScreen(createElement(MediaSearchScreen), {}, unfocus)
    await new Promise((r) => setTimeout(r, 30))
    expect(fakeHost.claims).toHaveLength(0)
    expect(fakeHost.header).toBeNull()
  })

  it('a player that is not focused does not take the screen immersive', async () => {
    mountScreen(
      createElement(MediaPlayerScreen, { itemId: 'm1' }),
      { 'mediaLibrary.getItem': movie },
      unfocus,
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(fakeHost.immersive).toBe(false)
  })
})

function unfocus(host: { focused: boolean }): void {
  host.focused = false
}
