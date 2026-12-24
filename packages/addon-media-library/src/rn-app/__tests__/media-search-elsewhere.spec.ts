// @vitest-environment jsdom
/**
 * The search screen's second section: titles outside the library with an "Open in <service>" link.
 * It is its own query, so its failure must leave the library hits alone.
 */
import { createElement } from 'react'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Linking } from './host-stubs/react-native.js'
import { MediaSearchScreen } from '../MediaSearchScreen.js'
import { isWebLink, parseStreamingList } from '../media-model.js'
import { mountScreen } from './mount.js'

const LIBRARY_HIT = {
  id: 'arr-series:s:1',
  kind: 'series',
  title: 'Dark Library',
  year: 2020,
  posterPath: null,
  addedAt: 1,
}
const ELSEWHERE_HIT = {
  kind: 'series',
  tmdbId: 100,
  title: 'Dark Matter',
  year: 2024,
  posterUrl: 'https://image.tmdb.org/t/p/w185/dm.jpg',
  providers: [
    {
      id: 8,
      name: 'Netflix',
      logoUrl: 'https://image.tmdb.org/t/p/w92/n.jpg',
      searchUrl: 'https://www.netflix.com/search?q=Dark%20Matter',
    },
  ],
  watchLink: 'https://www.themoviedb.org/tv/100/watch?locale=DE',
}

function search(view: ReturnType<typeof mountScreen>, text: string): void {
  fireEvent.change(view.getByLabelText('Search titles, people and episodes'), {
    target: { value: text },
  })
}

describe('search: not in your library', () => {
  beforeEach(() => {
    Linking.opened.length = 0
  })
  afterEach(cleanup)

  it('lists the library hits first, then the titles elsewhere, and opens the service search', async () => {
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.search': [LIBRARY_HIT],
      'mediaLibrary.searchElsewhere': [ELSEWHERE_HIT],
    })
    search(view, 'dark')
    await view.findByText('Dark Library')
    await view.findByText('Not in your library')
    await view.findByText('Dark Matter')
    fireEvent.click(view.getByLabelText('Open in Netflix'))
    expect(Linking.opened).toEqual(['https://www.netflix.com/search?q=Dark%20Matter'])
    expect(view.queryByLabelText('Where to watch')).toBeNull()
  })

  it('opens the region listing for a service with no search page of its own', async () => {
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.search': [],
      'mediaLibrary.searchElsewhere': [
        {
          ...ELSEWHERE_HIT,
          providers: [{ id: 15, name: 'Hulu', logoUrl: null, searchUrl: null }],
        },
      ],
    })
    search(view, 'dark')
    await view.findByText('Dark Matter')
    expect(view.queryByLabelText('Open in Hulu')).toBeNull()
    fireEvent.click(view.getByLabelText('Where to watch'))
    expect(Linking.opened).toEqual(['https://www.themoviedb.org/tv/100/watch?locale=DE'])
  })

  it('says nothing about availability when the provider read failed', async () => {
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.search': [],
      'mediaLibrary.searchElsewhere': [{ ...ELSEWHERE_HIT, providers: null }],
    })
    search(view, 'dark')
    await view.findByText('Dark Matter')
    expect(view.queryByText('Not on your streaming services')).toBeNull()
    expect(view.queryByLabelText('Where to watch')).toBeNull()
  })

  it('keeps the library hits when the online search fails, and says nothing about it', async () => {
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.search': [LIBRARY_HIT],
      'mediaLibrary.searchElsewhere': () => {
        throw new Error('tmdb down')
      },
    })
    search(view, 'dark')
    await view.findByText('Dark Library')
    await waitFor(() => expect(view.queryByText('Not in your library')).toBeNull())
    expect(view.queryByText('Could not search')).toBeNull()
  })

  it('shows the section even when the library has no hit', async () => {
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.search': [],
      'mediaLibrary.searchElsewhere': [ELSEWHERE_HIT],
    })
    search(view, 'dark')
    await view.findByText('Dark Matter')
    expect(view.getByText('Nothing found for “dark”')).toBeTruthy()
  })

  it('offers no link for a title no subscribed service streams', async () => {
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.search': [],
      'mediaLibrary.searchElsewhere': [{ ...ELSEWHERE_HIT, providers: [] }],
    })
    search(view, 'dark')
    await view.findByText('Not on your streaming services')
    expect(view.queryByLabelText('Open in Netflix')).toBeNull()
  })
})

describe('the online search answer', () => {
  it('drops a row it cannot read and keeps the rest', () => {
    const rows = parseStreamingList([
      ELSEWHERE_HIT,
      { tmdbId: 'x' },
      null,
      { ...ELSEWHERE_HIT, kind: 'episode' },
    ])
    expect(rows.map((row) => row.tmdbId)).toEqual([100])
  })

  it('opens only web addresses', () => {
    expect(isWebLink('https://www.themoviedb.org/tv/1')).toBe(true)
    expect(isWebLink('javascript:alert(1)')).toBe(false)
    expect(isWebLink(null)).toBe(false)
  })
})
