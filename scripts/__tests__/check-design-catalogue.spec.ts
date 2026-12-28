import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dashboardProblems, nativeProblems } from '../check-design-catalogue.js'
import {
  type DashboardWidgetVariants,
  readDashboardCode,
} from '../design/catalogue/code-registry.js'
import { readDashboardManifest } from '../design/catalogue/dashboard-manifest.js'
import { NATIVE_ENTRIES } from '../design/catalogue/native-entries.js'

const ROOT = resolve(import.meta.dirname, '../..')
const code = readDashboardCode(ROOT)
const manifest = readDashboardManifest(ROOT)
const drawn = NATIVE_ENTRIES.flatMap(({ pictures }) => pictures.map(({ name }) => name))

const without = (
  widgets: readonly DashboardWidgetVariants[],
  id: string,
  size: string,
): readonly DashboardWidgetVariants[] =>
  widgets.map((widget) =>
    widget.id === id
      ? {
          ...widget,
          variants: widget.variants.map((one) => ({
            ...one,
            sizes: one.sizes.filter((other) => other !== size),
          })),
        }
      : widget,
  )

describe('check-design-catalogue (planning#1716)', () => {
  it('passes on this repository', () => {
    expect(dashboardProblems(code, manifest)).toEqual([])
    expect(nativeProblems(drawn)).toEqual([])
  })

  it('names a size, a style and a widget the catalogue does not have', () => {
    expect(dashboardProblems(code, without(manifest, 'clock', '6x1'))).toEqual([
      'widget "clock", no style, size 6x1: in the code, and not in the catalogue',
    ])
    const noControl = manifest.map((widget) => ({
      ...widget,
      variants: widget.variants.filter(({ style }) => style !== 'control'),
    }))
    expect(dashboardProblems(code, noControl).join('\n')).toContain(
      'widget "device-tile", style "control", kind "light", size 2x3: in the code',
    )
    const noClock = manifest.filter(({ id }) => id !== 'clock')
    expect(dashboardProblems(code, noClock)[0]).toBe(
      'widget "clock": in the code, and not in the catalogue',
    )
  })

  it('names what the code does not have any more', () => {
    expect(dashboardProblems(without(code, 'clock', '6x1'), manifest)).toEqual([
      'widget "clock", no style, size 6x1: in the catalogue, and the code does not have it any more',
    ])
  })

  it('asks for the name and the sample of a new widget', () => {
    const [clock] = manifest.filter(({ id }) => id === 'clock')
    if (!clock) throw new Error('no clock')
    const more = [...manifest, { ...clock, id: 'moon' }]
    expect(dashboardProblems(more, more)).toEqual([
      '"moon" has no name in scripts/design/catalogue/dashboard-names.ts',
    ])
  })

  it('names a native picture without an entry, and an entry without its picture', () => {
    const [first = ''] = drawn
    expect(nativeProblems([...drawn.slice(1), 'new-widget-dark'])).toEqual([
      'new-widget-dark: the viewer draws this native picture, and no entry has it',
      `${first}: in a native entry, and the viewer does not draw it any more`,
    ])
    expect(nativeProblems(null)).toEqual([])
  })

  it('sees a native picture in two entries without any pictures given', () => {
    const [entry] = NATIVE_ENTRIES
    if (!entry) throw new Error('no native entries')
    expect(nativeProblems(null, [entry, { ...entry, id: 'again' }])).toHaveLength(
      entry.pictures.length,
    )
  })
})
