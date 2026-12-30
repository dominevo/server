/** Which large control a tile has: by what the hub offers on it. */
import type { DeviceTile } from '@dominevo/types'
import { expect, it } from 'vitest'
import {
  alarmHome,
  alarmVacation,
  alarmWithCode,
  blind,
  dimmerOff,
  dimmerOn,
  fanOn,
  garage,
  thermostat,
  vacuum,
} from '../../../__fixtures__/controls'
import {
  camera,
  lampOff,
  lockLocked,
  lockUnknown,
  offline,
  playerOff,
  playerPlaying,
  reading,
  tile,
} from '../../../__fixtures__/tiles'
import { formOf, largeFormFor, largeSizesOf } from '../../../model/large-form'

/** What the hub sends who may not act: the values stay, the commands do not. */
const lookOnly = (shown: DeviceTile): DeviceTile => {
  const { rowActions: _, remote: __, ...rest } = shown
  return { ...rest, primary: null, primaryGated: true }
}
const OSCILLATES = fanOn(1).rowActions?.filter(({ id }) => id === 'oscillation') ?? []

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
  ['an alarm that wants a code', alarmWithCode(1), null],
  ['an alarm in a mode the tile has no word for', alarmVacation(1), 'alarm'],
  ['a player with only its remote', { ...playerOff(1), primary: null, rowActions: [] }, 'player'],
  ['a player this person may only look at', lookOnly(playerPlaying(1)), null],
  ['a camera, though it has the colours of a player', camera(1), null],
  ['a light this person may only look at', lookOnly(dimmerOn(1)), null],
  ['a fan this person may only look at', lookOnly(fanOn(1)), null],
  ['a fan that only oscillates', { ...lookOnly(fanOn(1)), rowActions: OSCILLATES }, 'buttons'],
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
