// @vitest-environment jsdom
/** What draws the rows of the followed titles again: something of the title, not a key typed elsewhere. */
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { MediaCatalogueScreen } from '../MediaCatalogueScreen.js'
import { MediaFrameProvider } from '../media-frame.js'
import { Platform, windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

const drawn = vi.hoisted((): string[] => [])
vi.mock('../components/MediaCatalogueRow.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/MediaCatalogueRow.js')>()
  return {
    ...actual,
    MediaCatalogueRow: (props: Parameters<typeof actual.MediaCatalogueRow>[0]) => {
      drawn.push(props.testID ?? '')
      return actual.MediaCatalogueRow(props)
    },
  }
})
const scans = vi.hoisted(() => ({ count: 0 }))
vi.mock('../media-catalogue.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../media-catalogue.js')>()
  return {
    ...actual,
    calendarByTitle: (...args: Parameters<typeof actual.calendarByTitle>) => {
      scans.count += 1
      return actual.calendarByTitle(...args)
    },
  }
})

beforeEach(() => {
  Platform.OS = 'web'
  windowSize.width = 1440
})
afterEach(() => {
  cleanup()
  Platform.OS = 'ios'
  windowSize.width = 390
})

it('a key typed in the search of the calendar draws no followed title and scans no calendar', async () => {
  const title = (tmdbId: number, name: string) => ({
    kind: 'series',
    id: `f${tmdbId}`,
    title: name,
    tmdbId,
    year: 2030,
    createdAt: 1,
    libraryItemId: null,
    posterPath: null,
    catalogRefreshedAt: 5,
    fromSeason: 1,
    missingCount: 0,
    seasonCount: 3,
    airedCount: 20,
    ended: false,
    nextAirDate: '2099-01-01',
  })
  const release = {
    kind: 'series',
    followId: 'f1',
    seriesTitle: 'Amber Station',
    season: 3,
    episode: 6,
    title: null,
    airDate: '2099-01-01',
    hasFile: false,
  }
  mountScreen(
    createElement(
      MediaFrameProvider,
      { initial: 'catalogue', onRoot: () => undefined, onSettings: () => undefined },
      createElement(MediaCatalogueScreen),
    ),
    {
      'mediaLibrary.listFollowed': [title(1, 'Amber Station'), title(2, 'Border Line')],
      'mediaLibrary.calendar': [release],
    },
    (host) => {
      host.isAdmin = true
    },
  )
  await screen.findByText(/next: S03E06/)
  const field = await screen.findByTestId('media-calendar-search')
  drawn.length = 0
  const before = scans.count
  expect(before).toBeGreaterThan(0)
  fireEvent.change(field, { target: { value: 'amber' } })
  // the calendar did look again
  expect(drawn).toContain('media-calendar-row-f1')
  expect(drawn.filter((id) => id.startsWith('media-followed-'))).toEqual([])
  expect(scans.count).toBe(before)
})
