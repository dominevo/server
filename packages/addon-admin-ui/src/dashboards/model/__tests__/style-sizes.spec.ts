/** The styles and the sizes of planning#1695. */
import type { CoreWidgetId } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { CORE_WIDGETS } from '../../widgets/registry'
import {
  type DrawnStyle,
  drawnStyleOf,
  firstOf,
  fittingStyle,
  offeredStyles,
  type StyleSubject,
  scaleOf,
  sizesOfStyle,
  startStyleOf,
  stylesOf,
} from '../style-sizes'

const words = (sizes: readonly { readonly w: number; readonly h: number }[]): string =>
  sizes.map(({ w, h }) => `${w}x${h}`).join(' ')

describe('the sizes of a style', () => {
  it.each<readonly [StyleSubject, DrawnStyle, number | null, string, string]>([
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
    ['player', 'remote', null, '1x1 2x1 4x1 2x2 4x2', '4x1'],
    ['climate', 'chart', null, '2x1 4x1 2x2 4x2 6x2 6x3', '4x2'],
    ['reading', 'chart', null, '2x1 4x1 2x2 4x2 6x2 6x3', '4x2'],
    ['battery', 'chart', null, '2x1 4x1 2x2', '2x2'],
    ['camera', 'image', null, '2x1 2x2 4x2 4x3 6x3', '4x2'],
    ['player', 'image', null, '2x2 2x3 4x3 4x4', '4x3'],
    ['playing', 'image', null, '2x2 2x3 4x3 4x4', '4x3'],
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
    expect(stylesOf('light')).toEqual(['simple', 'control', 'full'])
    expect(firstOf('light', stylesOf('light'))).toBe('control')
    expect(stylesOf('climate')).toEqual(['simple', 'control', 'chart', 'full'])
    expect(firstOf('climate', stylesOf('climate'))).toBe('control')
    expect(stylesOf('other')).toEqual(['simple', 'chart', 'full'])
    expect(firstOf('other', stylesOf('other'))).toBe('simple')
    expect(stylesOf('scene')).toEqual(['control', 'full'])
    expect(firstOf('scene', stylesOf('scene'))).toBe('control')
  })

  it('start with the chart where there is only a value', () => {
    for (const subject of ['reading', 'battery'] as const) {
      expect(stylesOf(subject)).toEqual(['simple', 'chart', 'full'])
      expect(firstOf(subject, stylesOf(subject))).toBe('chart')
    }
  })

  it('have the day of a sensor, a lock and a camera to choose, and never to start with', () => {
    const starts = { sensor: 'simple', lock: 'control', camera: 'image', other: 'simple' } as const
    for (const subject of ['sensor', 'lock', 'camera', 'other'] as const) {
      expect(stylesOf(subject)).toContain('chart')
      expect(firstOf(subject, stylesOf(subject))).toBe(starts[subject])
      expect(scaleOf(subject, 'chart', null)).toEqual(scaleOf('reading', 'chart', null))
      expect(
        offeredStyles(subject, { readsHistory: false, readsCard: true, hasRemote: false }),
      ).not.toContain('chart')
    }
  })

  it('start with the picture where that is what there is to see', () => {
    expect(stylesOf('player')).toEqual(['simple', 'control', 'remote', 'image', 'full'])
    expect(firstOf('player', stylesOf('player'))).toBe('control')
    expect(stylesOf('camera')).toEqual(['simple', 'chart', 'image'])
    expect(stylesOf('playing')).toEqual(['simple', 'image', 'full'])
    for (const subject of ['camera', 'playing'] as const) {
      expect(firstOf(subject, stylesOf(subject))).toBe('image')
    }
  })

  it('offer the line of a day only to who may read it; the bar of a battery is for everybody', () => {
    const forPerson = (subject: StyleSubject) =>
      offeredStyles(subject, { readsHistory: false, readsCard: false, hasRemote: false })
    expect(forPerson('reading')).toEqual(['simple'])
    expect(firstOf('reading', forPerson('reading'))).toBe('simple')
    expect(forPerson('climate')).toEqual(['simple', 'control'])
    expect(forPerson('battery')).toEqual(['simple', 'chart'])
    // What is so now is no history.
    expect(forPerson('energy')).toEqual(['simple', 'chart'])
    expect(forPerson('weather')).toEqual(['simple', 'chart'])
    expect(
      offeredStyles('climate', { readsHistory: true, readsCard: true, hasRemote: false }),
    ).toEqual(stylesOf('climate'))
    // Drawn the same for everybody: who may not read it is told so.
    expect(fittingStyle('reading', 'chart')).toBe('chart')
  })

  it('offer the keys of a remote only for a player that has one, and to no other device', () => {
    const offered = (hasRemote: boolean) =>
      offeredStyles('player', { readsHistory: true, readsCard: false, hasRemote })
    expect(offered(true)).toEqual(['simple', 'control', 'remote', 'image'])
    expect(offered(false)).toEqual(['simple', 'control', 'image'])
    expect(fittingStyle('player', 'remote')).toBe('remote')
    // Any other device set to it is drawn as one without a style, and never first in it.
    for (const subject of ['light', 'playing', 'reading', 'lock'] as const) {
      expect(stylesOf(subject)).not.toContain('remote')
      expect(fittingStyle(subject, 'remote')).toBe('simple')
    }
    expect(firstOf('player', offered(true))).toBe('control')
  })

  it('offer the whole card only to who may read what is on it, and draw it the same for everybody', () => {
    const offered = (readsCard: boolean) =>
      offeredStyles('light', { readsHistory: true, readsCard, hasRemote: false })
    expect(offered(true)).toEqual(['simple', 'control', 'full'])
    expect(offered(false)).toEqual(['simple', 'control'])
    expect(fittingStyle('light', 'full')).toBe('full')
    // A camera has its picture, and a widget of the house is of no device.
    for (const subject of ['camera', 'energy', 'weather', 'room', 'lamps'] as const)
      expect(stylesOf(subject)).not.toContain('full')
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
    expect(of('device-tile', 'chart')).toBe('chart')
    expect(of('sensor-chart', 'chart')).toBe('chart')
    expect(of('battery', 'chart')).toBe('chart')
    expect(of('camera', 'image')).toBe('image')
    expect(of('camera-events', 'image')).toBeNull()
    expect(of('device-tile', 'full')).toBe('full')
    expect(of('media-player', 'full')).toBe('full')
    // Of one side of its device: not the card of all of it.
    expect(of('battery', 'full')).toBeNull()
    expect(of('sensor-chart', 'full')).toBeNull()
    expect(of('clock', 'simple')).toBeNull()
  })
})

it('knows the sizes of a style before any device is read', () => {
  const of = (style?: string, widgetId = 'device-tile') =>
    words(sizesOfStyle({ ...widget('widgaaaa', widgetId, [1]), look: { style } }))
  expect(of()).toBe('')
  expect(of('hologram')).toBe('')
  expect(of('simple')).toBe('1x1 2x1 3x1 4x1')
  expect(of('control')).toContain('4x3')
  // Those of a room are of no device.
  expect(of('control')).not.toContain('6x2')
  expect(of('chart')).toBe('2x1 4x1 2x2 4x2 6x2 6x3')
  expect(of('chart', 'battery')).toBe('2x1 4x1 2x2')
  expect(of('image')).toBe('2x2 2x3 4x3 4x4')
  expect(of('image', 'camera')).toBe('2x1 2x2 4x2 4x3 6x3')
  expect(of('full')).toMatch(/^4x3 4x4 6x3 4x5 /)
  expect(of('full')).toContain('6x11')
  expect(of('chart', 'energy')).toBe('4x1 2x2 4x2 6x2')
  expect(of('chart', 'weather')).toBe('2x2 4x2 6x2')
  expect(of('simple', 'weather')).toBe('1x1 2x1 3x1 4x1')
  expect(of('control', 'room')).toBe('4x1 2x2 4x2 6x2')
  expect(of('control', 'room-lights')).toBe('1x1 2x1 4x1 2x2 4x2 6x2')
})

describe('the style a widget of the catalogue is added with', () => {
  it.each<readonly [CoreWidgetId, DrawnStyle | null]>([
    ['camera', 'image'],
    ['sensor-chart', 'chart'],
    ['battery', 'chart'],
    ['energy', 'chart'],
    ['weather', 'chart'],
    ['room', 'control'],
    ['room-lights', 'control'],
    ['media-player', 'control'],
    ['clock', null],
    ['note', null],
    ['device-card', null],
  ])('%s: %s, at a size of that style', (widgetId, style) => {
    const one = widget('added001', widgetId, [1])
    expect(startStyleOf(one)).toBe(style)
    if (style === null) return
    const { defaultSize } = CORE_WIDGETS[widgetId]
    expect(sizesOfStyle({ ...one, look: { style } })).toContainEqual(defaultSize)
  })
})
