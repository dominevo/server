// @vitest-environment jsdom
/**
 * An announced season: a dashed entry after the others, its card when tapped, and the switch that
 * asks to be told when it gets a date (planning#1784).
 */
import { createElement } from 'react'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { parseAbsent, seasonChoices } from '../media-absent.js'
import { DEFAULT_MEDIA_PREFS, useMediaPrefsStore } from '../media-prefs-store.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { setKitAppRules } from './host-stubs/viewer-kit.js'
import {
  fakeRules,
  kindOf,
  ME,
  readyState,
  ruleOf,
  type FakeRules,
} from './media-notify-fixture.js'
import { mountScreen } from './mount.js'

let Screen: typeof import('../MediaSeriesScreen.js')['MediaSeriesScreen']
let hub: FakeRules
const dated = kindOf('season-dated')

beforeAll(async () => {
  setKitAppRules((options) => hub.useRules(options))
  Screen = (await import('../MediaSeriesScreen.js')).MediaSeriesScreen
})
beforeEach(() => {
  useMediaPrefsStore.setState({ ...DEFAULT_MEDIA_PREFS, hydrated: true })
  hub = fakeRules(readyState([dated], [ruleOf(dated)]))
})
afterEach(cleanup)

const announced = (over: Readonly<Record<string, unknown>> = {}) => ({
  seasonNumber: 3,
  date: null,
  overview: 'Back to the harbour.',
  announcedAt: null,
  ...over,
})

const mount = (seasons: readonly unknown[]) =>
  mountScreen(createElement(Screen, { seriesId: 'sr1' }), {
    'auth.me': { id: ME },
    'personalDeviceApp.listMine': [{ deviceId: 7 }],
    'mediaLibrary.getItem': {
      id: 'sr1',
      kind: 'series',
      title: 'Harbour Lights',
      addedAt: 1,
      playable: false,
    },
    'mediaLibrary.listSeasons': [
      { seasonNumber: 2, episodeCount: 1, watchedCount: 0, posterUrl: null },
    ],
    'mediaLibrary.listEpisodes': [
      {
        id: 'e1',
        kind: 'episode',
        title: 'Part',
        seriesId: 'sr1',
        seasonNumber: 2,
        episodeNumber: 1,
        addedAt: 1,
        playable: true,
        progress: null,
      },
    ],
    'mediaLibrary.listContinue': [],
    'mediaLibrary.listAbsentEpisodes': { episodes: [], seasons: [], announced: seasons },
  })

describe('what the hub says of announced seasons', () => {
  const base = { episodes: [], seasons: [] }

  it('is read, and an older hub says none', () => {
    expect(parseAbsent({ ...base, announced: [announced()] })?.announced).toEqual([announced()])
    expect(parseAbsent(base)?.announced).toEqual([])
    expect(
      parseAbsent({ ...base, announced: [announced({ date: 'soon' })] })?.announced[0]?.date,
    ).toBeNull()
  })

  it('stands after the others', () => {
    const choices = seasonChoices(
      [{ seasonNumber: 1, episodeCount: 1, watchedCount: 0, posterUrl: null }],
      parseAbsent({ ...base, announced: [announced()] }),
    )
    expect(choices.map((c) => [c.seasonNumber, c.announced !== null])).toEqual([
      [1, false],
      [3, true],
    ])
  })
})

describe('an announced season on the series page', () => {
  it('is an entry of its own, and its card says what is known', async () => {
    const view = mount([announced()])
    const entry = await view.findByTestId('media-season-3')
    expect(entry.textContent).toContain('Announced')
    expect(entry.textContent).toContain('No date')
    expect(view.queryByTestId('media-announced')).toBeNull()
    fireEvent.click(entry)
    const card = await view.findByTestId('media-announced')
    expect(card.textContent).toContain('Season 3')
    expect(card.textContent).toContain('The release date is not known yet.')
    expect(card.textContent).toContain('Back to the harbour.')
    await waitFor(() => expect(view.queryByTestId('media-episode-e1')).toBeNull())
  })

  it('says when it was seen and the year, when they are known', async () => {
    const view = mount([announced({ date: '2027', announcedAt: new Date(2025, 11, 3).getTime() })])
    fireEvent.click(await view.findByTestId('media-season-3'))
    const card = await view.findByTestId('media-announced')
    expect(card.textContent).toContain('Announced in December 2025.')
    expect(card.textContent).toContain('Expected in 2027.')
  })

  it('switches on the notice for its date', async () => {
    const view = mount([announced()])
    fireEvent.click(await view.findByTestId('media-season-3'))
    const toggle = await view.findByRole('switch', { name: 'Tell me when there is a date' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    await waitFor(() => expect(hub.rule('season-dated')?.enabled).toBe(true))
  })

  it('says that the notice is for every followed series', async () => {
    const view = mount([announced()])
    fireEvent.click(await view.findByTestId('media-season-3'))
    const card = await view.findByTestId('media-announced')
    await waitFor(() => expect(card.textContent).toContain('all the series you follow'))
    expect(card.textContent).not.toContain('calendar')
  })

  it('that became real while it was picked shows its episodes', async () => {
    const view = mount([announced()])
    fireEvent.click(await view.findByTestId('media-season-3'))
    await view.findByTestId('media-announced')
    fakeHost.hub['mediaLibrary.listSeasons'] = [
      { seasonNumber: 2, episodeCount: 1, watchedCount: 0, posterUrl: null },
      { seasonNumber: 3, episodeCount: 1, watchedCount: 0, posterUrl: null },
    ]
    fakeHost.hub['mediaLibrary.listEpisodes'] = [
      {
        id: 'e3',
        kind: 'episode',
        title: 'New part',
        seriesId: 'sr1',
        seasonNumber: 3,
        episodeNumber: 1,
        addedAt: 1,
        playable: true,
        progress: null,
      },
    ]
    fakeHost.hub['mediaLibrary.listAbsentEpisodes'] = { episodes: [], seasons: [], announced: [] }
    await view.client.invalidateQueries()
    await view.findByTestId('media-episode-e3')
    expect(view.queryByTestId('media-announced')).toBeNull()
  })

  it('of a day that is over says since when it is out', async () => {
    const view = mount([announced({ date: '2026-03-14' })])
    fireEvent.click(await view.findByTestId('media-season-3'))
    const card = await view.findByTestId('media-announced')
    expect(card.textContent).toContain('Out since March 14, 2026.')
  })

  it('that has its day says it, and offers no notice for one', async () => {
    const view = mount([announced({ date: '2027-03-14' })])
    fireEvent.click(await view.findByTestId('media-season-3'))
    const card = await view.findByTestId('media-announced')
    expect(card.textContent).toContain('March 14, 2027')
    expect(view.queryByRole('switch')).toBeNull()
  })
})
