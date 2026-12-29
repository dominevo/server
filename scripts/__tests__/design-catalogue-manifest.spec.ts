import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readDashboardCode } from '../design/catalogue/code-registry.js'
import { dashboardEntries, staleNames } from '../design/catalogue/dashboard-entries.js'
import {
  differenceOf,
  manifestText,
  parseDashboardManifest,
  readDashboardManifest,
} from '../design/catalogue/dashboard-manifest.js'
import { duplicatesIn } from '../design/catalogue/model.js'
import { NATIVE_ENTRIES, nativeDifference } from '../design/catalogue/native-entries.js'
import { entriesOfSpec } from '../design/catalogue/native-specs.js'

const ROOT = resolve(import.meta.dirname, '../..')
const code = readDashboardCode(ROOT)

describe('the dashboard manifest (planning#1716)', () => {
  it('reads widgets, styles, kinds and sizes off the code', () => {
    const tile = code.find(({ id }) => id === 'device-tile')
    expect(tile?.variants).toContainEqual({
      style: 'control',
      kind: 'climate',
      sizes: ['2x1', '4x1', '2x2', '2x3', '4x2', '4x3'],
    })
    expect(code.find(({ id }) => id === 'clock')?.variants).toEqual([
      { style: null, kind: null, sizes: ['2x1', '4x1', '6x1'] },
    ])
    expect(code.find(({ id }) => id === 'scene-button')?.placedOnly).toBe(true)
  })

  it('gives a widget that is of one thing its own styles, and a device none of those', () => {
    const energy = code.find(({ id }) => id === 'energy')?.variants ?? []
    expect(energy.map(({ style, kind }) => [style, kind])).toEqual([
      ['simple', null],
      ['chart', null],
      [null, null],
    ])
    const kinds = new Set(
      code.find(({ id }) => id === 'device-tile')?.variants.map(({ kind }) => kind),
    )
    expect(['reading', 'battery', 'playing', 'other'].filter((kind) => !kinds.has(kind))).toEqual(
      [],
    )
    expect(
      ['camera', 'energy', 'weather', 'room', 'lamps'].filter((one) => kinds.has(one)),
    ).toEqual([])
  })

  it('is what the code has, and survives being written and read', () => {
    expect(differenceOf(code, readDashboardManifest(ROOT))).toEqual({
      missing: [],
      gone: [],
      twice: [],
    })
    expect(parseDashboardManifest(manifestText(code))).toEqual(code)
  })

  it('names every word of the code, and nothing else', () => {
    expect(staleNames(code)).toEqual([])
    const entries = dashboardEntries(code).map(({ entry }) => entry)
    expect(entries.every(({ name, widgetName }) => name !== '' && widgetName !== '')).toBe(true)
  })

  it('never gives two entries of a widget the same words', () => {
    const words = dashboardEntries(code).map(({ entry }) =>
      [entry.widget, entry.group, entry.name].join(' / '),
    )
    expect(duplicatesIn(words)).toEqual([])
  })

  it('stops at a widget without a name', () => {
    const unnamed = [{ id: 'aquarium', placedOnly: false, variants: code[1]?.variants ?? [] }]
    expect(() => dashboardEntries(unnamed)).toThrow('"aquarium" has no name')
  })

  it('tells what can be chosen from old pages and limit cases', () => {
    const uses = new Map(dashboardEntries(code).map(({ entry }) => [entry.id, entry.use]))
    expect(uses.get('dashboard_device-tile_control_light_2x3')).toBe('choose')
    expect(uses.get('dashboard_device-tile_plain_2x1')).toBe('placed')
    expect(uses.get('dashboard_energy_chart_4x2')).toBe('choose')
    expect(uses.get('dashboard_energy_plain_4x2')).toBe('placed')
    expect(uses.get('dashboard_clock_plain_2x1')).toBe('choose')
    expect(uses.get('dashboard_scene-button_control_scene_2x1')).toBe('placed')
    expect(uses.get('dashboard_battery_plain_2x2_no-value')).toBe('limit')
  })
})

describe('the native manifest', () => {
  it('fills every hole, with one entry for dark and light', () => {
    const entries = entriesOfSpec({
      system: 'iphone',
      widget: 'Gauge',
      group: 'Small',
      picture: 'gauge-{style}{phone}-{look}',
      holes: {
        style: { ring: 'Arc', bar: 'Bar' },
        phone: { '': '', '-375': { name: 'small iPhone', limit: true } },
      },
    })
    expect(entries.map(({ name, use }) => [name, use])).toEqual([
      ['Arc', 'choose'],
      ['Arc, small iPhone', 'limit'],
      ['Bar', 'choose'],
      ['Bar, small iPhone', 'limit'],
    ])
    expect(entries[1]?.pictures).toEqual([
      { look: 'dark', name: 'gauge-ring-375-dark' },
      { look: 'light', name: 'gauge-ring-375-light' },
    ])
  })

  it('has no entry and no picture twice, and a name for each', () => {
    expect(duplicatesIn(NATIVE_ENTRIES.map(({ id }) => id))).toEqual([])
    expect(NATIVE_ENTRIES.filter(({ name }) => name === '')).toEqual([])
    const named = NATIVE_ENTRIES.flatMap(({ pictures }) => pictures.map(({ name }) => name))
    expect(nativeDifference(named)).toEqual({ missing: [], gone: [], twice: [] })
  })

  it('names a picture without an entry, and an entry without its picture', () => {
    const named = NATIVE_ENTRIES.flatMap(({ pictures }) => pictures.map(({ name }) => name))
    const drawn = [...named.filter((name) => name !== 'live-watch'), 'gauge-spiral-small-dark']
    expect(nativeDifference(drawn)).toEqual({
      missing: ['gauge-spiral-small-dark'],
      gone: ['live-watch'],
      twice: [],
    })
  })
})
