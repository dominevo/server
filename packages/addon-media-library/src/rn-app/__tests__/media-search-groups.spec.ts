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

  it('a group shows its first hits and reads all of them after a tap, alone', async () => {
    const asked: Readonly<Record<string, unknown>>[] = []
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': (input: Readonly<Record<string, unknown>>) => {
        asked.push(input)
        return input.limit === 60
          ? {
              ...ANSWER,
              titles: {
                items: [
                  summary('s1', 'series', 'Harbor Lights'),
                  summary('s2', 'series', 'Castle'),
                ],
                total: 14,
              },
              people: { items: [...ANSWER.people.items, ...ANSWER.people.items], total: 9 },
            }
          : { ...ANSWER, people: { ...ANSWER.people, total: 9 } }
      },
    })
    type(view, 'castle')
    await view.findByText('Show all 14')
    expect(view.queryByText('Castle')).toBeNull()
    expect(asked.map((input) => input.limit)).toEqual([12])
    fireEvent.click(view.getByTestId('media-search-titles-all'))
    await view.findByText('Castle')
    expect(asked.map((input) => input.limit)).toEqual([12, 60])
    // The hub answers 2 of the 14: said, with what to do about it, and no button that would do nothing.
    expect(view.getByText('2 of 14, refine the search')).toBeTruthy()
    expect(view.queryByText('Show all 14')).toBeNull()
    // The group that was not opened still shows its first hits.
    expect(view.getByText('Show all 9')).toBeTruthy()
    expect(view.getAllByText('Nora Castellan')).toHaveLength(1)
  })

  it('reading all that fails says so on the button, keeps the first hits and can be asked again', async () => {
    let fail = true
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': (input: Readonly<Record<string, unknown>>) => {
        if (input.limit !== 60) return ANSWER
        if (fail) throw new Error('down')
        return { ...ANSWER, titles: { items: [summary('s2', 'series', 'Castle')], total: 1 } }
      },
    })
    type(view, 'castle')
    fireEvent.click(await view.findByTestId('media-search-titles-all'))
    await view.findByText('Could not load. Try again')
    expect(view.getByText('Harbor Lights')).toBeTruthy()
    fail = false
    fireEvent.click(view.getByTestId('media-search-titles-all'))
    await view.findByText('Castle')
  })

  it('asks once the typing stopped, not once per letter, and no longer than the hub takes', async () => {
    const asked: unknown[] = []
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': (input: Readonly<Record<string, unknown>>) => {
        asked.push(input.query)
        return ANSWER
      },
    })
    const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 40))
    type(view, 'c')
    await pause()
    type(view, 'ca')
    await pause()
    type(view, 'cas')
    await view.findByText('Titles')
    expect(asked).toEqual(['cas'])
    expect(
      view.getByLabelText('Search titles, people and episodes').getAttribute('maxlength'),
    ).toBe('200')
  })

  it('an answer that arrives late never replaces the one of a newer text', async () => {
    let late: (answer: unknown) => void = () => undefined
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': (input: Readonly<Record<string, unknown>>) =>
        input.query === 'cas'
          ? new Promise((resolve) => {
              late = resolve
            })
          : { ...ANSWER, titles: { items: [summary('s9', 'series', 'Newer')], total: 1 } },
    })
    type(view, 'cas')
    await new Promise((resolve) => setTimeout(resolve, 320))
    type(view, 'castle')
    await view.findByText('Newer')
    late(ANSWER)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(view.getByText('Newer')).toBeTruthy()
    expect(view.queryByText('Harbor Lights')).toBeNull()
  })
})
