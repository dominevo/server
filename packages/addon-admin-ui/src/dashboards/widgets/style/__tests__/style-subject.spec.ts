/** What a widget with a style is of, by what the hub offers of its device. */
import type { DeviceTile } from '@dominevo/types'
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
import type { StyleSubject } from '../../../model/style-sizes'
import { styleSubjectOf } from '../style-subject'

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
    // Its code is typed in its card: it has no control here.
    ['an alarm that wants a code', alarmWithCode(1), 'other'],
    ['a player', playerPlaying(1), 'player'],
    ['a player that is off', playerOff(1), 'player'],
    ['a camera', camera(1), 'other'],
    ['a reading', reading(1, 'humidity', 'Bath', '40%'), 'other'],
    ['a device nobody may command', { ...dimmerOn(1), primary: null, rowActions: [] }, 'other'],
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
    expect(away('sensor-measurement')).toBe('other')
  })
})
