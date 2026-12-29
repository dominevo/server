/** What a widget with a style is of, by what the hub offers of its device. */
import { type DeviceTile, TILE_ACTION_SOURCES, TILE_KINDS, type TileKind } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  alarmHome,
  alarmWithCode,
  blind,
  dimmerOff,
  dimmerOn,
  fanOn,
  garage,
  siren,
  thermostat,
  vacuum,
} from '../../../__fixtures__/controls'
import {
  camera,
  lampOn,
  lockLocked,
  lockUnknown,
  offline,
  playerOff,
  playerPlaying,
  reading,
  scene,
  tile,
} from '../../../__fixtures__/tiles'
import { firstOf, scaleOf, type StyleSubject, stylesOf } from '../../../model/style-sizes'
import { widget } from '../../../__fixtures__/documents'
import {
  chosenSubjectOf,
  drawnSubjectOf,
  styleSubjectOf,
  widgetInStyle,
  widgetSubjectOf,
} from '../style-subject'

/** A light whose brightness is a stepper of the row, and one that only turns on and off. */
const onOffLamp: DeviceTile = {
  ...lampOn(1),
  rowActions: lampOn(1).rowActions?.filter(({ id }) => id !== 'setLevel'),
}

describe('what a widget with a style is of', () => {
  it.each<readonly [string, DeviceTile, StyleSubject]>([
    ['a dimmed light', dimmerOn(1), 'light'],
    ['a dimmed light that is off', dimmerOff(1), 'light'],
    ['a light turned on and off', onOffLamp, 'lamp'],
    ['a fan', fanOn(1), 'fan'],
    ['a blind', blind(1), 'cover'],
    ['a garage door', garage(1), 'cover'],
    ['a thermostat', thermostat(1, 'heating'), 'climate'],
    ['a thermostat that is off', thermostat(1, 'off'), 'climate'],
    ['a lock', lockLocked(1), 'lock'],
    ['a robot', vacuum(1), 'buttons'],
    ['a siren', siren(1), 'buttons'],
    ['a scene', scene(1), 'scene'],
    ['an alarm', alarmHome(1), 'alarm'],
    ['an alarm that wants a code', alarmWithCode(1), 'alarm'],
    ['a player', playerPlaying(1), 'player'],
    ['a player that is off', playerOff(1), 'player'],
    ['a camera', camera(1), 'other'],
    ['a reading', reading(1, 'humidity', 'Bath', '40%'), 'reading'],
    [
      'a player this person may only look at',
      { ...playerPlaying(1), primary: null, primaryGated: true, rowActions: [] },
      'playing',
    ],
    ['a battery', { ...reading(1, 'power', 'Remote', '12%'), role: 'battery' }, 'battery'],
    [
      'a thermostat this person may only look at',
      { ...thermostat(1, 'heating'), primary: null, primaryGated: true, rowActions: [] },
      'reading',
    ],
    [
      'a device this person may only look at',
      { ...dimmerOn(1), primary: null, primaryGated: true, rowActions: [] },
      'other',
    ],
  ])('%s', (_name, of, subject) => {
    expect(styleSubjectOf(of)).toBe(subject)
  })

  it('stays what it was while it does not answer', () => {
    expect(styleSubjectOf(offline(1))).toBe('fan')
    expect(styleSubjectOf(lockUnknown(1))).toBe('lock')
    const away = (kind: DeviceTile['kind']) => styleSubjectOf(tile(1, { kind, state: 'offline' }))
    expect(away('light')).toBe('light')
    expect(away('cover')).toBe('cover')
    expect(away('climate')).toBe('climate')
    expect(away('alarm')).toBe('alarm')
    expect(away('media')).toBe('player')
    expect(away('vacuum')).toBe('buttons')
    expect(away('action')).toBe('scene')
    expect(away('sensor-measurement')).toBe('reading')
  })
})

describe('every kind of device', () => {
  const canBeCommanded = (kind: TileKind): boolean =>
    Object.keys(TILE_ACTION_SOURCES[kind]).length > 0
  const at = (kind: TileKind, state: string): DeviceTile => tile(1, { kind, role: kind, state })

  it.each(TILE_KINDS)('%s that is away is added in the style the hub has commands for', (kind) => {
    const subject = styleSubjectOf(at(kind, 'offline'))
    const first = firstOf(subject, stylesOf(subject))
    const watched = kind === 'sensor-measurement' ? 'chart' : 'simple'
    expect(first).toBe(canBeCommanded(kind) ? 'control' : watched)
  })

  it.each(
    TILE_KINDS,
  )('%s has the same style and sizes away, not known and between two states', (kind) => {
    const facts = ['offline', 'unknown', 'moving'].map((state) => {
      const subject = styleSubjectOf(at(kind, state))
      return { subject, scale: scaleOf(subject, 'control', 4) }
    })
    expect(new Set(facts.map((one) => JSON.stringify(one))).size).toBe(1)
  })
})

it('a widget of one side of a device is of that, whatever else the device is', () => {
  const of = (widgetId: string) => widgetSubjectOf(widget('widgaaaa', widgetId, [1]), lockLocked(1))
  expect(of('battery')).toBe('battery')
  expect(of('sensor-chart')).toBe('reading')
  expect(of('camera')).toBe('camera')
  expect(of('device-tile')).toBe('lock')
})

it('a camera is added as its own widget with its picture, and as a tile without it', () => {
  const tileWidget = widget('widgaaaa', 'device-tile', [1])
  expect(chosenSubjectOf(tileWidget, camera(1))).toBe('camera')
  expect(widgetSubjectOf(tileWidget, camera(1))).toBe('other')
  expect(widgetInStyle(tileWidget, camera(1), 'image')).toMatchObject({
    widgetId: 'camera',
    look: { style: 'image' },
  })
  expect(widgetInStyle(tileWidget, camera(1), 'simple').widgetId).toBe('device-tile')
  expect(widgetInStyle(tileWidget, playerPlaying(1), 'image').widgetId).toBe('device-tile')
})

describe('a camera already placed', () => {
  const look = { style: 'image', icon: 'cctv' }
  const placed = {
    ...widget('widgaaaa', 'camera', [1], { title: 'Garden', fit: 'contain', later: 'kept' }),
    look,
    tap: { kind: 'none' as const },
  }

  it('is a tile without its picture, and its own widget again with it', () => {
    expect(chosenSubjectOf(placed, camera(1))).toBe('camera')
    const simple = widgetInStyle(placed, camera(1), 'simple')
    expect(simple).toEqual({
      ...placed,
      widgetId: 'device-tile',
      config: { title: 'Garden', later: 'kept' },
      look: { ...look, style: 'simple' },
    })
    const named = { ...simple, config: { ...simple.config, line: 'name' } }
    expect(widgetInStyle(named, camera(1), 'image')).toEqual({
      ...placed,
      config: { title: 'Garden', later: 'kept' },
    })
  })

  it('as another widget stays that one', () => {
    const battery = widget('widgaaaa', 'battery', [1])
    expect(chosenSubjectOf(battery, camera(1))).toBe('battery')
    expect(widgetInStyle(battery, camera(1), 'simple').widgetId).toBe('battery')
  })
})

it('keeps what it is while it offers nothing, and has no form to draw then', () => {
  const moving: DeviceTile = { ...lockLocked(1), state: 'moving', primary: null, rowActions: [] }
  expect(styleSubjectOf(moving)).toBe('lock')
  expect(drawnSubjectOf(moving)).toBeNull()
  expect(drawnSubjectOf(lockLocked(1))).toBe('lock')
})
