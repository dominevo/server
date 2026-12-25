// @vitest-environment jsdom
/**
 * The age limit on screen. For an administrator: who has which limit, and the sheet that sets it.
 * For the person: that titles are hidden from them. "Not known" is never drawn as "no limit".
 */
import { createElement, Fragment } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaSettingsBody } from '../MediaSettingsScreen.js'
import { MediaBrowseScreen } from '../MediaBrowseScreen.js'
import { MediaHomeScreen } from '../MediaHomeScreen.js'
import { MediaListScreen } from '../MediaListScreen.js'
import { MediaSearchScreen } from '../MediaSearchScreen.js'
import { MediaAgeLimits } from '../components/MediaAgeLimits.js'
import { MediaMyAgeLimit } from '../components/MediaMyAgeLimit.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { windowSize } from './host-stubs/react-native.js'
import { setKitRow } from './host-stubs/viewer-kit.js'
import { CAST_KEY } from '../use-media-cast.js'
import { MEDIA_KEY } from '../use-media.js'
import { mountScreen } from './mount.js'

type Input = Readonly<Record<string, unknown>>

const NORA = {
  userId: 'nora',
  username: 'Nora',
  maxAge: 12,
  showUnrated: false,
  unreadable: false,
  sees: { movies: 41, series: 1 },
}
const LIVIA = { ...NORA, userId: 'livia', username: 'Livia', maxAge: null }
const DAMAGED = { ...NORA, unreadable: true, maxAge: null, sees: null }
const answer = (...people: readonly unknown[]): unknown => ({
  people,
  unrated: { movies: 7, series: 2 },
})
const LIST = 'mediaLibrary.listAgeLimits'
const SET = 'mediaLibrary.setAgeLimit'
const MINE = 'mediaLibrary.getAgeLimit'
const never = (): Promise<never> => new Promise(() => undefined)
const fails = (message: string) => (): never => {
  throw new Error(message)
}
const limits = createElement(MediaAgeLimits)
const isDisabled = (node: HTMLElement): boolean =>
  node.hasAttribute('disabled') || node.getAttribute('aria-disabled') === 'true'
const sent = (): readonly Input[] =>
  fakeHost.mutations.filter((m) => m.method === 'setAgeLimit').map((m) => m.input)

beforeEach(() => {
  windowSize.width = 390
  setKitRow(true)
})
/** The cache of the screen under test, for what no control of it can bring about. */
let cache: QueryClient | null = null
function Cache(): null {
  cache = useQueryClient()
  return null
}
const withCache = (screen: ReturnType<typeof createElement>) =>
  createElement(Fragment, null, screen, createElement(Cache))
const readAgain = async (): Promise<void> => {
  await act(async () => {
    await cache?.invalidateQueries({ queryKey: MEDIA_KEY })
  })
}
afterEach(cleanup)

describe('the limits an administrator sees', () => {
  it('each person with their limit, and how much they can see under it', async () => {
    const view = mountScreen(limits, { [LIST]: answer(NORA, LIVIA) })
    const nora = await view.findByTestId('media-age-person-nora')
    expect(nora.textContent).toContain('Up to age 12')
    expect(nora.textContent).toContain('Sees 41 movies and 1 series')
    const livia = view.getByTestId('media-age-person-livia')
    expect(livia.textContent).toContain('No limit')
    expect(livia.textContent).not.toContain('Sees')
  })

  it('is loading, and says nothing of a limit, until the hub answered', () => {
    const view = mountScreen(limits, { [LIST]: never })
    expect(view.getByTestId('media-age-pending')).toBeTruthy()
    expect(view.queryByText('No limit')).toBeNull()
  })

  it('a failed read is an error with a retry, never "no limit"', async () => {
    let down = true
    const view = mountScreen(limits, {
      [LIST]: () => (down ? fails('down')() : answer(NORA)),
    })
    await view.findByText('Could not load the age limits')
    expect(view.queryByText('No limit')).toBeNull()
    down = false
    fireEvent.click(view.getByText('Retry'))
    await view.findByTestId('media-age-person-nora')
  })

  it('values that could not be read again are said to be old, with a retry', async () => {
    let state: 'up' | 'down' = 'up'
    const view = mountScreen(withCache(limits), {
      [LIST]: () => (state === 'up' ? answer(NORA, LIVIA) : fails('down')()),
    })
    await view.findByTestId('media-age-person-nora')
    expect(view.queryByTestId('media-age-stale')).toBeNull()
    state = 'down'
    await readAgain()
    const stale = await view.findByTestId('media-age-stale')
    expect(stale.textContent).toContain('may be old')
    expect(view.getByTestId('media-age-person-nora').textContent).toContain('Up to age 12')
    state = 'up'
    fireEvent.click(view.getByTestId('media-age-stale-retry'))
    await waitFor(() => expect(view.queryByTestId('media-age-stale')).toBeNull())
  })

  it('a viewer without the kit row says the same, and opens the same sheet', async () => {
    setKitRow(false)
    const view = mountScreen(limits, { [LIST]: answer(NORA, LIVIA) })
    const row = await view.findByTestId('media-age-person-nora')
    expect(row.textContent).toContain('Nora')
    expect(row.textContent).toContain('Up to age 12')
    expect(view.container.textContent).toContain('Sees 41 movies and 1 series')
    fireEvent.click(row)
    expect(view.getByTestId('media-age-sheet')).toBeTruthy()
  })

  it('an answer that cannot be read is a failed read', async () => {
    const view = mountScreen(limits, { [LIST]: answer({ userId: 'nora', username: 'Nora' }) })
    await view.findByText('Could not load the age limits')
  })

  it('a hub without age limits shows no section', async () => {
    const view = mountScreen(limits, { [LIST]: null })
    await waitFor(() => expect(view.container.textContent).toBe(''))
  })

  it('a stored limit that cannot be read says so, and that the person sees nothing', async () => {
    const view = mountScreen(limits, { [LIST]: answer(DAMAGED, LIVIA) })
    const row = await view.findByTestId('media-age-person-nora')
    expect(row.textContent).toContain('Set it again')
    expect(row.textContent).toContain('sees nothing')
    expect(row.textContent).not.toContain('No limit')
  })

  it('a count the hub could not make is said, not drawn as zero', async () => {
    const view = mountScreen(limits, { [LIST]: answer({ ...NORA, sees: null }, LIVIA) })
    const row = await view.findByTestId('media-age-person-nora')
    expect(row.textContent).toContain('Could not count')
  })

  it('says when nobody else has an account', async () => {
    const view = mountScreen(limits, { [LIST]: answer(LIVIA) })
    await view.findByText(/only account/)
    cleanup()
    const two = mountScreen(limits, { [LIST]: answer(LIVIA, NORA) })
    await two.findByTestId('media-age-person-nora')
    expect(two.queryByText(/only account/)).toBeNull()
  })

  it('is part of the administration, and is not asked for by anybody else', async () => {
    let asked = 0
    const hub = {
      [LIST]: () => {
        asked += 1
        return answer(NORA)
      },
    }
    mountScreen(createElement(MediaSettingsBody), hub)
    expect(asked).toBe(0)
    cleanup()
    const view = mountScreen(createElement(MediaSettingsBody), hub, (host) => {
      host.isAdmin = true
    })
    fireEvent.click(view.getByRole('tab', { name: 'People' }))
    await view.findByTestId('media-age-person-nora')
  })
})

describe('setting a limit', () => {
  it('writes nothing until Save, then only what changed, and shows the answer of the hub', async () => {
    let people: readonly unknown[] = [NORA, LIVIA]
    const view = mountScreen(limits, {
      [LIST]: () => answer(...people),
      [SET]: (input: Input) => {
        const saved = { ...NORA, ...input, sees: { movies: 99, series: 5 } }
        people = [saved, LIVIA]
        return saved
      },
    })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByTestId('media-age-option-16'))
    expect(sent()).toEqual([])
    fireEvent.click(view.getByTestId('media-age-save'))
    await waitFor(() => expect(view.queryByTestId('media-age-sheet')).toBeNull())
    expect(sent()).toEqual([{ userId: 'nora', maxAge: 16 }])
    expect(view.getByTestId('media-age-person-nora').textContent).toContain(
      'Sees 99 movies and 5 series',
    )
  })

  it('shows the row the hub answered with, without waiting for the list to be read again', async () => {
    let reads = 0
    const view = mountScreen(limits, {
      [LIST]: () => {
        reads += 1
        return reads === 1 ? answer(NORA, LIVIA) : never()
      },
      [SET]: { ...NORA, maxAge: 16, sees: { movies: 99, series: 5 } },
    })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByTestId('media-age-option-16'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await waitFor(() =>
      expect(view.getByTestId('media-age-person-nora').textContent).toContain('Sees 99 movies'),
    )
  })

  it('reopened while its save is on the way, the switch alone never writes the old age back', async () => {
    let settle = (): void => undefined
    let stored: Readonly<Record<string, unknown>> = NORA
    const view = mountScreen(limits, {
      [LIST]: () => answer(stored, LIVIA),
      [SET]: (input: Input) => {
        stored = { ...stored, ...input }
        const saved = stored
        return new Promise((resolve) => {
          settle = () => resolve(saved)
        })
      },
    })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByTestId('media-age-option-6'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await view.findByText('Saving…')
    fireEvent.click(view.getByLabelText('Close'))
    fireEvent.click(view.getByTestId('media-age-person-nora'))
    settle()
    await waitFor(() =>
      expect(view.getByTestId('media-age-option-6').getAttribute('aria-selected')).toBe('true'),
    )
    expect(isDisabled(view.getByTestId('media-age-save'))).toBe(true)
    fireEvent.click(view.getByRole('switch'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await waitFor(() => expect(sent()).toHaveLength(2))
    expect(sent()[1]).toEqual({ userId: 'nora', showUnrated: true })
  })

  it('the change of another administrator shows under an open sheet, and is not undone', async () => {
    let stored = NORA
    const view = mountScreen(withCache(limits), {
      [LIST]: () => answer(stored, LIVIA),
      [SET]: (input: Input) => ({ ...stored, ...input }),
    })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByRole('switch'))
    stored = { ...NORA, maxAge: 6 }
    await readAgain()
    await waitFor(() =>
      expect(view.getByTestId('media-age-option-6').getAttribute('aria-selected')).toBe('true'),
    )
    fireEvent.click(view.getByTestId('media-age-save'))
    await waitFor(() => expect(sent()).toEqual([{ userId: 'nora', showUnrated: true }]))
  })

  it('after a save everything else of the library is asked again: the limit may be one’s own', async () => {
    let own = { maxAge: 12, showUnrated: false }
    const both = createElement(Fragment, null, limits, createElement(MediaMyAgeLimit))
    const view = mountScreen(both, {
      [LIST]: answer(NORA, LIVIA),
      [MINE]: () => own,
      [SET]: (input: Input) => {
        own = { ...own, maxAge: 6 }
        return { ...NORA, ...input }
      },
    })
    await view.findByText(/Your limit is “Up to age 12”/)
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByTestId('media-age-option-6'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await view.findByText(/Your limit is “Up to age 6”/)
  })

  it('closing the sheet writes nothing', async () => {
    const view = mountScreen(limits, { [LIST]: answer(NORA, LIVIA) })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByTestId('media-age-option-none'))
    fireEvent.click(view.getByLabelText('Close'))
    expect(view.queryByTestId('media-age-sheet')).toBeNull()
    expect(sent()).toEqual([])
  })

  it('the switch for titles without a rating says how many there are, and goes with a limit only', async () => {
    const view = mountScreen(limits, {
      [LIST]: answer(NORA, LIVIA),
      [SET]: (input: Input) => ({ ...NORA, ...input }),
    })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    expect(view.getByTestId('media-age-sheet').textContent).toContain('7 movies and 2 series')
    fireEvent.click(view.getByTestId('media-age-option-none'))
    expect(view.queryByRole('switch')).toBeNull()
    fireEvent.click(view.getByTestId('media-age-option-12'))
    fireEvent.click(view.getByRole('switch'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await waitFor(() => expect(sent()).toEqual([{ userId: 'nora', showUnrated: true }]))
  })

  it('is saving while the hub has not answered, and a second tap sends nothing', async () => {
    const view = mountScreen(limits, { [LIST]: answer(NORA, LIVIA), [SET]: never })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByTestId('media-age-option-6'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await view.findByText('Saving…')
    fireEvent.click(view.getByTestId('media-age-save'))
    fireEvent.click(view.getByTestId('media-age-option-18'))
    expect(sent()).toEqual([{ userId: 'nora', maxAge: 6 }])
    expect(view.getByTestId('media-age-option-6').getAttribute('aria-selected')).toBe('true')
  })

  it('a refused save keeps the sheet and the choice, and says so', async () => {
    const view = mountScreen(limits, { [LIST]: answer(NORA, LIVIA), [SET]: fails('refused') })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByTestId('media-age-option-6'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await view.findByText('Could not save the limit')
    expect(view.getByTestId('media-age-option-6').getAttribute('aria-selected')).toBe('true')
    expect(view.getByTestId('media-age-person-nora').textContent).toContain('Up to age 12')
  })

  it('a refusal that arrives after the sheet was closed is still told', async () => {
    let refuse = (): void => undefined
    const view = mountScreen(limits, {
      [LIST]: answer(NORA, LIVIA),
      [SET]: () =>
        new Promise((_, reject) => {
          refuse = () => reject(new Error('refused'))
        }),
    })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByTestId('media-age-option-6'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await view.findByText('Saving…')
    fireEvent.click(view.getByLabelText('Close'))
    refuse()
    await waitFor(() =>
      expect(fakeHost.notices.map((n) => n.title)).toEqual(['Could not save the limit']),
    )
  })

  it('a limit that became unreadable meanwhile asks for the age again', async () => {
    const view = mountScreen(limits, {
      [LIST]: answer(NORA, LIVIA),
      [SET]: fails('age-limit-unreadable: the age limit stored for nora cannot be read'),
    })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    fireEvent.click(view.getByRole('switch'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await view.findByText(/Choose an age again/)
  })

  it('an unreadable limit has no age chosen, cannot be saved without one, and is written whole', async () => {
    const view = mountScreen(limits, {
      [LIST]: answer(DAMAGED, LIVIA),
      [SET]: (input: Input) => ({ ...NORA, ...input }),
    })
    fireEvent.click(await view.findByTestId('media-age-person-nora'))
    for (const option of ['none', '0', '6', '12', '14', '16', '18'])
      expect(view.getByTestId(`media-age-option-${option}`).getAttribute('aria-selected')).not.toBe(
        'true',
      )
    fireEvent.click(view.getByTestId('media-age-save'))
    expect(sent()).toEqual([])
    fireEvent.click(view.getByTestId('media-age-option-none'))
    fireEvent.click(view.getByTestId('media-age-save'))
    await waitFor(() =>
      expect(sent()).toEqual([{ userId: 'nora', maxAge: null, showUnrated: false }]),
    )
  })
})

describe('what the person is told', () => {
  const mine = createElement(MediaMyAgeLimit)

  it('their limit, that titles are hidden, and nothing to change it with', async () => {
    const view = mountScreen(mine, { [MINE]: { maxAge: 12, showUnrated: false } })
    await view.findByText(/Up to age 12/)
    expect(view.container.textContent).toContain('without a rating')
    expect(view.container.querySelectorAll('button')).toHaveLength(0)
  })

  it('with the switch on, titles without a rating are not said to be hidden', async () => {
    const view = mountScreen(mine, { [MINE]: { maxAge: 12, showUnrated: true } })
    await view.findByText(/Up to age 12/)
    expect(view.container.textContent).not.toContain('without a rating')
  })

  it('the limit read for one person is never shown to the next one signed in', async () => {
    let next = false
    const view = mountScreen(withCache(mine), {
      'auth.me': { id: 'one' },
      [MINE]: () => (next ? never() : { maxAge: 12, showUnrated: false }),
    })
    await view.findByText(/Up to age 12/)
    next = true
    act(() => {
      cache?.setQueryData([...CAST_KEY, 'me'], 'two')
    })
    await view.findByTestId('media-my-age-pending')
    expect(view.queryByText(/Up to age 12/)).toBeNull()
  })

  it('nothing without a limit, and nothing from a hub that has none', async () => {
    const view = mountScreen(mine, { [MINE]: { maxAge: null, showUnrated: false } })
    await waitFor(() => expect(view.container.textContent).toBe(''))
    cleanup()
    const old = mountScreen(mine, { [MINE]: null })
    await waitFor(() => expect(old.container.textContent).toBe(''))
  })

  it('not answered yet, a failed read and an unreadable limit are three different texts', async () => {
    const pending = mountScreen(mine, { [MINE]: never })
    expect(pending.getByTestId('media-my-age-pending')).toBeTruthy()
    cleanup()
    const failed = mountScreen(mine, { [MINE]: fails('down') })
    await failed.findByText(/Could not read whether you have an age limit/)
    expect(failed.getByText('Retry')).toBeTruthy()
    cleanup()
    const damaged = mountScreen(mine, { [MINE]: fails('age-limit-unreadable: x') })
    await damaged.findByText(/Ask an administrator to set it again/)
  })
})

describe('an empty list under a limit', () => {
  const nothing = {
    items: [],
    nextCursor: null,
    total: 0,
    sectionTotal: 0,
    facets: { states: [], genres: [], decades: [] },
    letters: [],
    person: null,
  }
  const movies = createElement(MediaBrowseScreen, { section: 'movies' })
  const browse = 'mediaLibrary.browse'

  it('does not say the library has no movies: it says titles are hidden', async () => {
    const limited = { [browse]: nothing, [MINE]: { maxAge: 0, showUnrated: false } }
    const view = mountScreen(movies, limited)
    await view.findByText(/Titles above it are hidden/)
    expect(view.queryByText('No movies yet')).toBeNull()
    cleanup()
    const free = mountScreen(movies, {
      [browse]: nothing,
      [MINE]: { maxAge: null, showUnrated: false },
    })
    await free.findByText('No movies yet')
  })

  it('a limit not known yet does not become an empty library either', async () => {
    const view = mountScreen(movies, { [browse]: nothing, [MINE]: never })
    await view.findByText('Nothing to show here')
    expect(view.queryByText('No movies yet')).toBeNull()
  })

  it('My list says it too, and says whom to ask when the limit cannot be read', async () => {
    const myList = createElement(MediaListScreen, { list: 'my-list' })
    const none = { 'mediaLibrary.listWatchlist': { items: [], total: 0 } }
    const view = mountScreen(myList, { ...none, [MINE]: { maxAge: 6, showUnrated: false } })
    await view.findByText(/Titles above it are hidden/)
    expect(view.queryByText('My list is empty')).toBeNull()
    cleanup()
    const free = mountScreen(myList, { ...none, [MINE]: { maxAge: null, showUnrated: false } })
    await free.findByText('My list is empty')
    cleanup()
    const refuse = fails('age-limit-unreadable: x')
    const damaged = mountScreen(myList, {
      'mediaLibrary.listWatchlist': refuse,
      [MINE]: refuse,
    })
    await damaged.findByText(/Ask an administrator to set it again/)
  })

  it('a limit that could not be read does not become an empty library', async () => {
    const view = mountScreen(movies, { [browse]: nothing, [MINE]: fails('down') })
    await view.findByText(/Could not read whether you have an age limit/)
    expect(view.queryByText('No movies yet')).toBeNull()
  })

  it('a library refused for an unreadable limit says whom to ask', async () => {
    const view = mountScreen(movies, {
      [browse]: fails('age-limit-unreadable: the age limit stored for x cannot be read'),
      [MINE]: fails('age-limit-unreadable: x'),
    })
    await view.findByText(/Ask an administrator to set it again/)
  })

  it('a search that finds nothing says it too', async () => {
    const none = { items: [], total: 0 }
    const view = mountScreen(createElement(MediaSearchScreen), {
      'mediaLibrary.searchLibrary': { titles: none, people: none, episodes: none },
      [MINE]: { maxAge: 12, showUnrated: false },
    })
    const input = view.container.querySelector('input')
    if (input === null) throw new Error('no search field')
    fireEvent.change(input, { target: { value: 'amber' } })
    await view.findByText(/Titles above it are hidden/)
  })

  it('the home does not say the library is empty either', async () => {
    const empty = {
      'mediaLibrary.listContinue': [],
      'mediaLibrary.listRecentlyAdded': [],
      'mediaLibrary.listWatchlist': { items: [], total: 0 },
      [browse]: nothing,
    }
    const home = createElement(MediaHomeScreen)
    const view = mountScreen(home, { ...empty, [MINE]: { maxAge: 6, showUnrated: false } })
    await view.findByText(/Titles above it are hidden/)
    expect(view.queryByText('The media library is empty')).toBeNull()
    cleanup()
    const free = mountScreen(home, { ...empty, [MINE]: { maxAge: null, showUnrated: false } })
    await free.findByText('The media library is empty')
  })

  it('a home refused for an unreadable limit says whom to ask', async () => {
    const refuse = fails('age-limit-unreadable: x')
    const view = mountScreen(createElement(MediaHomeScreen), {
      'mediaLibrary.listContinue': refuse,
      'mediaLibrary.listRecentlyAdded': refuse,
      'mediaLibrary.listWatchlist': refuse,
      [browse]: refuse,
      [MINE]: refuse,
    })
    await view.findByText(/Ask an administrator to set it again/)
  })
})
