import { describe, expect, it } from 'vitest'
import { MEDIA_LIBRARY_CLUSTER_SCHEMA, defaultProviderRows } from '../../settings.js'
import {
  SETTINGS_PAGES,
  analysisWindow,
  answeringSources,
  folderCount,
  orderedRows,
  parseProviderRows,
  parseSettingsValues,
  replaceProvider,
  serviceState,
  sourceState,
  type ProviderRow,
} from '../media-settings-model.js'
import { LIBRARY_SECTIONS, SERVICES_SECTIONS } from '../media-settings-tabs.js'

const STORED = { $secret: 'secret://x', v: 1, set: true }
const row = (id: string, over: Partial<ProviderRow> = {}): ProviderRow => ({
  id,
  name: id.toUpperCase(),
  enabled: true,
  apiKey: '',
  ...over,
})

describe('the pages of the settings', () => {
  const served = MEDIA_LIBRARY_CLUSTER_SCHEMA.sections.map((section) => section.id).toSorted()

  it('draw every section of the settings form exactly once', () => {
    const drawn = Object.values(SETTINGS_PAGES).flatMap((page) => page.sectionIds)
    expect([...drawn].toSorted()).toEqual(served)
  })

  it('and so do the forms of an older viewer', () => {
    expect([...LIBRARY_SECTIONS, ...SERVICES_SECTIONS].toSorted()).toEqual(served)
  })
})

describe('the values the rows say', () => {
  it('reads each field of the served form by its key, else its default', () => {
    expect(
      parseSettingsValues({
        sections: [
          {
            id: 'a',
            fields: [
              { type: 'text', key: 'one', value: 'x' },
              { type: 'text', key: 'two', default: 'y' },
            ],
          },
        ],
      }),
    ).toEqual({ one: 'x', two: 'y' })
    expect(parseSettingsValues(null)).toBeNull()
    expect(parseSettingsValues({ nope: 1 })).toBeNull()
  })

  it('counts the folders of both lists', () => {
    expect(folderCount({ folderRoots: '/a\n/b\n', videoRoots: '/c' })).toBe(3)
    expect(folderCount({})).toBe(0)
  })

  it('says the analysis window the hub uses', () => {
    expect(analysisWindow({ analysisWindowStart: '02:00', analysisWindowEnd: '05:30' })).toEqual({
      from: '02:00',
      to: '05:30',
    })
    expect(analysisWindow({ analysisWindowStart: '', analysisWindowEnd: 'no' })).toEqual({
      from: '01:00',
      to: '07:00',
    })
    expect(analysisWindow({ analysisWindowStart: '03:00', analysisWindowEnd: '03:00' })).toBe(
      'always',
    )
  })

  it('says why a source does not answer', () => {
    expect(sourceState(row('tmdb'))).toBe('no-key')
    expect(sourceState(row('tmdb', { apiKey: STORED }))).toBe('on')
    expect(sourceState(row('tmdb', { apiKey: STORED, enabled: false }))).toBe('off')
    expect(sourceState(row('local'))).toBe('on')
  })

  it('names the first two online sources that answer', () => {
    const rows = [
      row('local'),
      row('tmdb', { apiKey: STORED }),
      row('omdb'),
      row('tvmaze'),
      row('anilist'),
    ]
    expect(answeringSources(rows)).toEqual(['TMDB', 'TVMAZE'])
  })

  it('says whether a service is used, set and off, or not connected', () => {
    const set = { seriesArrUrl: 'http://x', seriesArrKey: STORED }
    expect(serviceState(set, 'series')).toBe('active')
    expect(serviceState({ ...set, seriesArrSourceEnabled: false }, 'series')).toBe('off')
    expect(serviceState({ seriesArrUrl: 'http://x' }, 'series')).toBe('none')
    expect(serviceState({ plexUrl: 'http://x', plexToken: STORED }, 'plex')).toBe('ready')
    expect(serviceState({}, 'movies')).toBe('none')
  })
})

describe('the sources a person puts in order or changes', () => {
  const rows = parseProviderRows(defaultProviderRows()) ?? []

  it('are read from the stored list, and nothing else passes for it', () => {
    expect(rows.length).toBeGreaterThan(5)
    expect(parseProviderRows(undefined)).toBeNull()
    expect(parseProviderRows([{ nope: 1 }])).toBeNull()
  })

  it('keep every row, its stored key included, in the new order', () => {
    const held = [row('local'), row('tmdb', { apiKey: STORED })]
    expect(orderedRows(held, ['tmdb', 'local'])).toEqual([held[1], held[0]])
    // a row the order does not name is not lost
    expect(orderedRows(held, ['tmdb']).map((r) => r.id)).toEqual(['tmdb', 'local'])
  })

  it('change one row and leave the others as they were', () => {
    const held = [row('local'), row('tmdb', { apiKey: STORED })]
    const next = replaceProvider(held, 'tmdb', { enabled: false })
    expect(next).toEqual([held[0], { ...held[1], enabled: false }])
    expect(next[1]?.apiKey).toBe(STORED)
  })
})
