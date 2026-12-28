/** The styles and the sizes of planning#1695. */
import { describe, expect, it } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import {
  drawnStyleOf,
  firstStyleOf,
  fittingStyle,
  scaleOf,
  sizesOfStyle,
  type StyleSubject,
  stylesOf,
} from '../style-sizes'

const words = (sizes: readonly { readonly w: number; readonly h: number }[]): string =>
  sizes.map(({ w, h }) => `${w}x${h}`).join(' ')

describe('the sizes of a style', () => {
  it.each<readonly [StyleSubject, 'simple' | 'control', number | null, string, string]>([
    ['light', 'simple', null, '1x1 2x1 3x1 4x1', '2x1'],
    ['other', 'simple', null, '1x1 2x1 3x1 4x1', '2x1'],
    ['light', 'control', null, '1x1 2x1 4x1 2x2 2x3 4x2', '2x3'],
    ['fan', 'control', null, '1x1 2x1 4x1 2x2 2x3 4x2', '2x3'],
    ['lamp', 'control', null, '1x1 2x1 4x1 2x2', '2x2'],
    ['cover', 'control', null, '2x1 4x1 2x2 2x3 4x2', '2x3'],
    ['climate', 'control', null, '2x1 4x1 2x2 2x3 4x2 4x3', '2x3'],
    ['lock', 'control', null, '1x1 2x1 2x2', '2x2'],
    ['buttons', 'control', null, '2x1 4x1 2x2', '2x2'],
    ['scene', 'control', null, '1x1 2x1 2x2', '2x1'],
    ['alarm', 'control', 2, '4x1 2x2 4x2', '4x2'],
    ['alarm', 'control', 4, '4x1 2x2 4x2', '4x2'],
    ['alarm', 'control', 5, '2x3 4x2 4x3', '4x2'],
    ['alarm', 'control', 6, '2x3 4x2 4x3', '4x2'],
    ['player', 'control', null, '2x1 4x1 2x2 4x2', '4x1'],
  ])('%s, %s, %s modes', (subject, style, modes, sizes, start) => {
    const scale = scaleOf(subject, style, modes)
    expect(scale && words(scale.sizes)).toBe(sizes)
    expect(scale && words([scale.start])).toBe(start)
    expect(scale?.sizes).toContainEqual(scale?.start)
    // Every style fits a phone.
    expect(scale?.sizes.some(({ w }) => w <= 4)).toBe(true)
  })

  it('of an alarm are not known before its modes are', () => {
    expect(scaleOf('alarm', 'control', null)).toBeNull()
    expect(scaleOf('alarm', 'simple', null)).not.toBeNull()
  })
})

describe('the styles of a device', () => {
  it('start with a control where there is something to command', () => {
    expect(stylesOf('light')).toEqual(['simple', 'control'])
    expect(firstStyleOf('light')).toBe('control')
    expect(stylesOf('other')).toEqual(['simple'])
    expect(firstStyleOf('other')).toBe('simple')
    expect(stylesOf('scene')).toEqual(['control'])
  })

  it('fall back to the simple one when the stored one does not fit any more', () => {
    expect(fittingStyle('other', 'control')).toBe('simple')
    expect(scaleOf('other', 'control', null)).toEqual(scaleOf('other', 'simple', null))
    expect(fittingStyle('light', 'control')).toBe('control')
    expect(fittingStyle('scene', 'simple')).toBe('control')
  })

  it('are read only where a widget can have one, and only the ones drawn here', () => {
    const of = (widgetId: string, style?: string) =>
      drawnStyleOf({ ...widget('widgaaaa', widgetId, [1]), look: { style } })
    expect(of('device-tile', 'control')).toBe('control')
    expect(of('scene-button', 'control')).toBe('control')
    expect(of('device-tile')).toBeNull()
    expect(of('device-tile', 'hologram')).toBeNull()
    expect(of('device-tile', 'chart')).toBeNull()
    expect(of('clock', 'simple')).toBeNull()
  })
})

it('knows the sizes of a style before any device is read', () => {
  const of = (style?: string) =>
    words(sizesOfStyle({ ...widget('widgaaaa', 'device-tile', [1]), look: { style } }))
  expect(of()).toBe('')
  expect(of('hologram')).toBe('')
  expect(of('simple')).toBe('1x1 2x1 3x1 4x1')
  expect(of('control')).toContain('4x3')
})
