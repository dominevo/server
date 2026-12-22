// @vitest-environment jsdom
/** The app's sentences come from its own catalogues: one module constant to the kit, both languages complete. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CALENDAR_CATALOGS, useCalendarText } from '../use-calendar-text.js'

const seen = vi.hoisted(() => ({ catalogs: [] as unknown[] }))
vi.mock('../kit-parts.js', () => ({
  useKitCatalog: (catalogs: unknown) => {
    seen.catalogs.push(catalogs)
    return (key: string): string => `t:${key}`
  },
}))

const calendarKeys = (catalog: Readonly<Record<string, string>>): string[] => Object.keys(catalog).filter((key) => !key.startsWith('manifest.')).sort()

/** A key is there, or its plural forms are. */
const has = (catalog: Readonly<Record<string, string>>, key: string): boolean => catalog[key] !== undefined || catalog[`${key}_other`] !== undefined

describe('useCalendarText', () => {
  it('hands the kit the same catalogues object on every render', () => {
    const { result, rerender } = renderHook(() => useCalendarText())
    rerender()
    expect(result.current('v2.calendarApp.title')).toBe('t:v2.calendarApp.title')
    expect(seen.catalogs.length).toBeGreaterThan(1)
    expect(new Set(seen.catalogs).size).toBe(1)
    expect(seen.catalogs[0]).toBe(CALENDAR_CATALOGS)
  })

  it('carries English and Italian with the same keys', () => {
    expect(calendarKeys(CALENDAR_CATALOGS['it'] ?? {})).toEqual(calendarKeys(CALENDAR_CATALOGS.en))
  })

  it('has plural forms for the counted sentence, in both languages', () => {
    for (const catalog of [CALENDAR_CATALOGS.en, CALENDAR_CATALOGS['it'] ?? {}]) {
      expect(catalog['v2.calendarApp.dayLabelCount_one']).toBeTruthy()
      expect(catalog['v2.calendarApp.dayLabelCount_other']).toBeTruthy()
    }
  })

  it('has every key the screens ask for', () => {
    const dir = join(__dirname, '..')
    const files = readdirSync(dir).filter((name) => /\.tsx?$/.test(name))
    const used = new Set<string>()
    for (const file of files) {
      for (const match of readFileSync(join(dir, file), 'utf8').matchAll(/\bt\(\s*'((?:v2|common)\.[\w.]+)'/g)) used.add(match[1] ?? '')
    }
    expect(used.size).toBeGreaterThan(20)
    const missing = [...used].filter((key) => !has(CALENDAR_CATALOGS.en, key) || !has(CALENDAR_CATALOGS['it'] ?? {}, key))
    expect(missing).toEqual([])
  })
})
