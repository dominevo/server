// @vitest-environment jsdom
/** The search answers in groups: titles, people and episodes; a person opens their titles. */
import { createElement } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MediaSearchScreen } from '../MediaSearchScreen.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const summary = (id: string, kind: string, name: string): Record<string, unknown> => ({
  id,
  kind,
  title: name,
  year: 2019,
  posterPath: null,
  addedAt: 1,
})

const ANSWER = {
  titles: { items: [summary('s1', 'series', 'Harbor Lights')], total: 14 },
  people: {
    items: [{ id: 7, name: 'Nora Castellan', photoPath: null, titleCount: 3 }],
    total: 1,
  },
  episodes: {
    items: [
      {
        ...summary('e1', 'episode', 'The Castle Gate'),
        seriesId: 's1',
        seasonNumber: 2,
        episodeNumber: 5,
        seriesTitle: 'Harbor Lights',
      },
    ],
    total: 1,
  },
}

function type(view: ReturnType<typeof mountScreen>, text: string): void {
  fireEvent.change(view.getByLabelText('Search titles, people and episodes'), {
    target: { value: text },
  })
}

describe('grouped search', () => {
  it('asks the hub once per query and draws the three groups, saying when one holds more', async () => {
    const asked: unknown[] = []
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': (input: unknown) => {
        asked.push(input)
        return ANSWER
      },
    })
    type(view, ' castle ')
    await view.findByText('Titles')
    expect(asked).toEqual([{ query: 'castle', limit: 12, language: 'en' }])
    expect(view.getByText('1 of 14')).toBeTruthy()
    expect(view.getByText('People')).toBeTruthy()
    expect(view.getByText('3 titles')).toBeTruthy()
    expect(view.getByText('Episodes')).toBeTruthy()
    expect(view.getByText('Harbor Lights · 2x05')).toBeTruthy()
  })

  it('a person opens the titles they worked on, an episode its series on that episode', async () => {
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': ANSWER,
    })
    type(view, 'castle')
    fireEvent.click(await view.findByTestId('media-search-person-7'))
    expect(fakeHost.navCalls.at(-1)).toEqual({ method: 'push', args: ['Person', { id: 7 }] })
    fireEvent.click(view.getByTestId('media-search-episode-e1'))
    expect(fakeHost.navCalls.at(-1)).toEqual({
      method: 'push',
      args: ['Series', { id: 's1', season: 2, episode: 'e1' }],
    })
  })

  it('only people found is a result, not "no results"', async () => {
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': {
        ...ANSWER,
        titles: { items: [], total: 0 },
        episodes: { items: [], total: 0 },
      },
    })
    type(view, 'nora')
    await view.findByText('Nora Castellan')
    expect(view.queryByText(/Nothing found/)).toBeNull()
    expect(view.queryByText('Titles')).toBeNull()
  })

  it('nothing found says so; a failed search is an error', async () => {
    const empty = { items: [], total: 0 }
    const none = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': { titles: empty, people: empty, episodes: empty },
    })
    type(none, 'zz')
    await none.findByText(/Nothing found/)
    cleanup()
    const failed = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': () => {
        throw new Error('down')
      },
    })
    type(failed, 'zz')
    await failed.findByText('Could not search')
    expect(failed.queryByText(/Nothing found/)).toBeNull()
  })
})
