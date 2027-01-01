import { describe, expect, it } from 'vitest'
import enCatalog from '../../i18n/en.json' with { type: 'json' }
import itCatalog from '../../i18n/it.json' with { type: 'json' }
import { hydrateSchema, type ConfigUISchemaWithValues } from '@dominevo/types'
import { mediaLibraryActions } from '../custom-actions.js'
import {
  MEDIA_LIBRARY_CLUSTER_SCHEMA,
  MediaLibrarySettingsSchema,
  presentIntervals,
} from '../settings.js'

const en: Readonly<Record<string, string>> = enCatalog
const it_: Readonly<Record<string, string>> = itCatalog

const served = (stored: Record<string, unknown>): ConfigUISchemaWithValues =>
  presentIntervals(hydrateSchema(MEDIA_LIBRARY_CLUSTER_SCHEMA, stored))

const fieldOf = (form: ConfigUISchemaWithValues, key: string): Record<string, unknown> => {
  const found = form.sections
    .flatMap((section) => section.fields)
    .find((field) => 'key' in field && field.key === key)
  if (found === undefined) throw new Error(`no field ${key}`)
  return { ...found }
}

const valuesOf = (field: Record<string, unknown>): string[] => {
  const options = field['options']
  return Array.isArray(options) ? options.map((option) => String(option.value)) : []
}

describe('the interval settings', () => {
  it.each(['rescanMinutes', 'readyGroupWindowMin'])('%s is chosen from a list', (key) => {
    expect(fieldOf(served({}), key)['type']).toBe('select')
  })

  it('serves a stored number as text, so the list shows it', () => {
    expect(fieldOf(served({ rescanMinutes: 60 }), 'rescanMinutes')['value']).toBe('60')
  })

  it('keeps a stored value that is not in the list, and offers it', () => {
    const field = fieldOf(served({ rescanMinutes: 45 }), 'rescanMinutes')
    expect(field['value']).toBe('45')
    expect(valuesOf(field)).toContain('45')
    expect(valuesOf(fieldOf(served({}), 'rescanMinutes'))).not.toContain('45')
  })

  it('shows the default where nothing was stored', () => {
    expect(fieldOf(served({}), 'rescanMinutes')['value']).toBe('60')
    expect(fieldOf(served({}), 'readyGroupWindowMin')['value']).toBe('10')
  })

  it('reads the chosen text back as a number', () => {
    const parsed = MediaLibrarySettingsSchema.parse({
      rescanMinutes: '30',
      readyGroupWindowMin: '15',
    })
    expect([parsed.rescanMinutes, parsed.readyGroupWindowMin]).toEqual([30, 15])
    expect(MediaLibrarySettingsSchema.parse({}).rescanMinutes).toBe(60)
  })
})

describe('the import of what an arr app follows', () => {
  it.each([
    ['__arr-follow-run-series', 'series'],
    ['__arr-follow-run-movies', 'movie'],
  ])('%s imports one kind, and asks first', (key, kind) => {
    const field = fieldOf(served({}), key)
    expect(field['paramsStatic']).toEqual({ kind })
    expect(field['confirmMessage']).toEqual(expect.any(String))
    expect(field['action']).toBe('arrFollowImportRun')
  })

  it('keeps preview and import as two rows', () => {
    expect(fieldOf(served({}), '__arr-follow-preview-series')['action']).toBe(
      'arrFollowImportPreview',
    )
    expect(fieldOf(served({}), '__arr-follow-preview-movies')['paramsStatic']).toEqual({
      kind: 'movie',
    })
  })

  it('takes the kind, and none at all', () => {
    const { input } = mediaLibraryActions.arrFollowImportRun
    expect(input.parse({ kind: 'series' })).toEqual({ kind: 'series' })
    expect(input.parse({})).toEqual({})
  })
})

describe('what the administrator reads', () => {
  const sectionOf = (id: string): Record<string, unknown> => ({
    ...MEDIA_LIBRARY_CLUSTER_SCHEMA.sections.find((section) => section.id === id),
  })

  it('says what an equal, empty or invalid window means', () => {
    const said = String(sectionOf('analysisWhen')['description'])
    expect(said).toContain('same start and end means all day')
    expect(said).toContain('01:00–07:00')
  })

  it.each([
    ['seriesConnection', 'Sonarr'],
    ['seriesFolders', 'Sonarr'],
    ['seriesImport', 'Sonarr'],
    ['moviesConnection', 'Radarr'],
    ['moviesFolders', 'Radarr'],
    ['moviesImport', 'Radarr'],
    ['plexFolders', 'Plex'],
    ['plexImport', 'Plex'],
  ])('%s names its app in its heading', (id, app) => {
    expect(sectionOf(id)['title']).toContain(app)
  })

  it('has every question of a button in both languages', () => {
    const buttons = MEDIA_LIBRARY_CLUSTER_SCHEMA.sections
      .flatMap((section) => section.fields)
      .flatMap((field) => (field.type === 'addon-action-button' ? [field] : []))
      .filter((field) => field.confirmMessage !== undefined)
    expect(buttons.length).toBe(4)
    for (const button of buttons) {
      const key = button.confirmMessageKey?.replace('media-library:', '') ?? ''
      expect(en[key]).toBe(button.confirmMessage)
      expect(it_[key]).toEqual(expect.any(String))
      expect(it_[key]).not.toBe(en[key])
    }
  })
})
