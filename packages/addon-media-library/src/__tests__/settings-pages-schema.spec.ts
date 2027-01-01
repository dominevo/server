import { describe, expect, it } from 'vitest'
import { hydrateSchema, type ConfigUISchemaWithValues } from '@dominevo/types'
import { mediaLibraryActions } from '../custom-actions.js'
import {
  MEDIA_LIBRARY_CLUSTER_SCHEMA,
  MediaLibrarySettingsSchema,
  presentIntervals,
} from '../settings.js'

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
