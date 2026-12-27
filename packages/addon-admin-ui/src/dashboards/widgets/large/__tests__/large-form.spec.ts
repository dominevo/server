/** Which large control a tile has: by what the hub offers on it. */
import type { DeviceTile } from '@dominevo/types'
import { expect, it } from 'vitest'
import {
  alarmHome,
  blind,
  dimmerOff,
  dimmerOn,
  fanOn,
  garage,
  thermostat,
  vacuum,
} from '../../../__fixtures__/controls'
import {
  lampOff,
  lockLocked,
  lockUnknown,
  offline,
  playerOff,
  reading,
  tile,
} from '../../../__fixtures__/tiles'
import { formOf, largeFormFor, largeSizesOf } from '../large-form'

it.each<[string, DeviceTile, ReturnType<typeof formOf>]>([
  ['a dimmable light', dimmerOn(1), 'level'],
  ['the same light when it is off', dimmerOff(1), 'level'],
  ['a light that only turns on', lampOff(1), 'buttons'],
  ['a blind', blind(1), 'position'],
  ['a garage door', garage(1), 'position'],
  ['a fan', fanOn(1), 'speed'],
  ['a thermostat that is off', thermostat(1, 'off'), 'thermal'],
  ['a player that is off', playerOff(1), 'player'],
  ['an alarm', alarmHome(1), 'alarm'],
  [
    'an alarm that wants a code',
    { ...alarmHome(1), secondary: [], primary: null, rowActions: [] },
    null,
  ],
  ['a lock', lockLocked(1), 'buttons'],
  ['a vacuum', vacuum(1), 'buttons'],
  ['a lock nobody knows the state of', lockUnknown(1), null],
  ['what cannot be reached', offline(1), null],
  ['a reading', reading(1, 'temperature', 'Bath', '21°'), null],
  ['a switch this person may only look at', tile(1, { state: 'on' }), null],
])('%s', (_, shown, form) => {
  expect(formOf(shown)).toBe(form)
})

it('is drawn from its own size up, and offers its sizes only when it has one', () => {
  const light = dimmerOn(1)
  expect(largeFormFor(light, { w: 4, h: 2 })).toBeNull()
  expect(largeFormFor(light, { w: 2, h: 3 })).toBe('level')
  expect(largeFormFor(light, { w: 4, h: 4 })).toBe('level')
  const climate = thermostat(1, 'heating')
  expect(largeFormFor(climate, { w: 2, h: 2 })).toBeNull()
  expect(largeFormFor(climate, { w: 4, h: 2 })).toBe('thermal')
  expect(largeSizesOf(climate)).toEqual([
    { w: 2, h: 3 },
    { w: 4, h: 2 },
  ])
  expect(largeSizesOf(reading(1, 'humidity', 'Bath', '58%'))).toEqual([])
})
