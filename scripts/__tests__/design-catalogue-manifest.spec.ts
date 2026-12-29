import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  dashboardCodeOf,
  MANY_MODES_KIND,
  readDashboardCode,
  REGISTRY_FILE,
} from '../design/catalogue/code-registry.js'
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
import { DASHBOARD_FILES, readFrom, STYLE_RULES } from './design-catalogue-fixtures.js'
import { itRealTree } from './lib/real-tree.js'

const ROOT = resolve(import.meta.dirname, '../..')
/** Committed with the names and samples it is checked against; the code itself is only for `itRealTree`. */
const manifest = readDashboardManifest(ROOT)

describe('the dashboard manifest (planning#1716)', () => {
  it('reads widgets, styles, kinds and sizes off the code', () => {
    const code = dashboardCodeOf(readFrom(), STYLE_RULES)
    expect(code).toEqual([
      {
        id: 'clock',
        placedOnly: false,
        variants: [{ style: null, kind: null, sizes: ['2x1', '4x1'] }],
      },
      {
        id: 'device-tile',
        placedOnly: false,
        variants: [
          { style: 'control', kind: 'climate', sizes: ['2x1', '2x2'] },
          { style: 'control', kind: 'alarm', sizes: ['2x1', '2x2'] },
          { style: 'control', kind: MANY_MODES_KIND, sizes: ['4x3'] },
          { style: 'control', kind: 'scene', sizes: ['2x1', '2x2'] },
          { style: null, kind: null, sizes: ['1x1'] },
        ],
      },
      // Of one thing: its own styles, and no kind. A device has none of those: no "energy" above.
      {
        id: 'energy',
        placedOnly: false,
        variants: [
          { style: 'simple', kind: null, sizes: ['2x1', '2x2'] },
          { style: 'chart', kind: null, sizes: ['2x1', '2x2'] },
          { style: null, kind: null, sizes: ['4x2'] },
        ],
      },
      {
        id: 'scene-button',
        placedOnly: true,
        variants: [{ style: null, kind: null, sizes: ['2x1'] }],
      },
    ])
    expect(parseDashboardManifest(manifestText(code))).toEqual(code)
  })

  it('stops at a table it cannot read, and says which', () => {
    const spread = DASHBOARD_FILES[REGISTRY_FILE]?.replace('clock:', '...MORE, clock:') ?? ''
    expect(() => dashboardCodeOf(readFrom({ [REGISTRY_FILE]: spread }), STYLE_RULES)).toThrow(
      `${REGISTRY_FILE}: cannot read "...MORE"`,
    )
  })

  itRealTree('is what the code has', () => {
    expect(differenceOf(readDashboardCode(ROOT), manifest)).toEqual({
      missing: [],
      gone: [],
      twice: [],
    })
  })

  it('names every word of the manifest, and nothing else', () => {
    expect(staleNames(manifest)).toEqual([])
    const entries = dashboardEntries(manifest).map(({ entry }) => entry)
    expect(entries.every(({ name, widgetName }) => name !== '' && widgetName !== '')).toBe(true)
  })

  it('never gives two entries of a widget the same words', () => {
    const words = dashboardEntries(manifest).map(({ entry }) =>
      [entry.widget, entry.group, entry.name].join(' / '),
    )
    expect(duplicatesIn(words)).toEqual([])
  })

  it('stops at a widget without a name', () => {
    const unnamed = [{ id: 'aquarium', placedOnly: false, variants: manifest[1]?.variants ?? [] }]
    expect(() => dashboardEntries(unnamed)).toThrow('"aquarium" has no name')
  })

  it('tells what can be chosen from old pages and limit cases', () => {
    const uses = new Map(dashboardEntries(manifest).map(({ entry }) => [entry.id, entry.use]))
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
