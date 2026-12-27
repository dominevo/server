/** The large controls and the tiles of one cell, for the screenshots (`?dashboards=large`). */
import type { DeviceDetail, DeviceTile } from '@dominevo/types'
import type { DashboardContent } from '@dominevo/types/client'
import {
  ALARM_STATUS,
  alarmHome,
  alarmOff,
  alarmVacation,
  alarmWithCode,
  blind,
  colourDetail,
  dimmerOff,
  dimmerOn,
  fanDetail,
  fanOn,
  garage,
  PLAYER_STATUS,
  thermostat,
  vacuum,
  VACATION_STATUS,
} from './controls'
import { at, pos, widget } from './documents'
import {
  camera,
  lockLocked,
  offline,
  playerOff,
  playerPlaying,
  playerWithMute,
  reading,
  text,
  tile,
} from './tiles'

const door = (deviceId: number): DeviceTile =>
  tile(deviceId, {
    kind: 'sensor-binary',
    role: 'contact',
    state: 'open',
    tone: 'danger',
    lit: true,
    icon: 'door-open',
    name: 'Door',
    stateText: text('Open'),
  })

export const LARGE_TILES: readonly DeviceTile[] = [
  dimmerOn(140),
  blind(141),
  thermostat(142, 'heating'),
  fanOn(143),
  playerPlaying(144, 'Kitchen'),
  lockLocked(145),
  vacuum(146),
  alarmHome(147),
  door(148),
  reading(149, 'temperature', 'Bathroom', '21.4°'),
  dimmerOff(150, 'Desk lamp'),
  garage(151),
  thermostat(152, 'waiting', 'Bedroom'),
  thermostat(153, 'off', 'Study'),
  thermostat(154, 'heating', 'Living room'),
  alarmOff(155),
  playerOff(156, 'TV'),
  offline(157),
  alarmVacation(158),
  playerWithMute(159, true, 'Speaker'),
  camera(160, 'Entrance'),
  alarmWithCode(161),
]

export const LARGE_DETAILS: readonly DeviceDetail[] = [colourDetail(140), fanDetail(143)]

/** What only the state of the capability says, by device. */
export const LARGE_STATUS: ReadonlyMap<number, object> = new Map<number, object>([
  [144, PLAYER_STATUS],
  [147, ALARM_STATUS],
  [155, { ...ALARM_STATUS, state: 'disarmed' }],
  [158, VACATION_STATUS],
])

const tileOf = (deviceId: number, config = {}) =>
  widget(`large${deviceId}`, 'device-tile', [deviceId], config)
const small = (deviceId: number, config = {}) =>
  widget(`small${deviceId}`, 'device-tile', [deviceId], config)
const named = (deviceId: number) =>
  widget(`named${deviceId}`, 'device-tile', [deviceId], { line: 'name' })

const SMALL = [140, 148, 149, 145]

export const DEMO_LARGE: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [
    {
      id: 'largepag',
      title: 'Controls',
      icon: 'house',
      sections: [
        {
          id: 'smalltil',
          title: 'Small',
          widgets: [
            ...SMALL.map((id) => small(id)),
            ...SMALL.map(named),
            small(157),
            small(199),
            named(157),
            small(150),
          ],
        },
        {
          id: 'largetil',
          title: 'Large',
          widgets: [140, 141, 142, 143, 144, 145, 146, 147].map((id) => tileOf(id)),
        },
        {
          id: 'othertil',
          title: 'Other states',
          widgets: [150, 151, 152, 153, 154, 155, 156, 157, 161].map((id) => tileOf(id)),
        },
        {
          id: 'moretile',
          title: 'More states',
          widgets: [158, 159, 160].map((id) => tileOf(id)),
        },
      ],
      layouts: {
        phone: {
          sections: [
            pos(
              'smalltil',
              0,
              0,
              4,
              ...SMALL.map((id, x) => at(`small${id}`, x, 0, 1, 1)),
              ...SMALL.map((id, x) => at(`named${id}`, x, 1, 1, 1)),
              at('small157', 0, 2, 1, 1),
              at('small199', 1, 2, 1, 1),
              at('named157', 2, 2, 1, 1),
              at('small150', 3, 2, 1, 1),
            ),
            pos(
              'largetil',
              0,
              3,
              4,
              at('large140', 0, 0, 2, 3),
              at('large141', 2, 0, 2, 3),
              at('large142', 0, 3, 2, 3),
              at('large143', 2, 3, 2, 3),
              at('large144', 0, 6, 4, 3),
              at('large145', 0, 9, 2, 2),
              at('large146', 2, 9, 2, 2),
              at('large147', 0, 11, 4, 2),
            ),
            pos(
              'othertil',
              0,
              16,
              4,
              at('large150', 0, 0, 2, 3),
              at('large151', 2, 0, 2, 3),
              at('large152', 0, 3, 2, 3),
              at('large153', 2, 3, 2, 3),
              at('large154', 0, 6, 4, 2),
              at('large155', 0, 8, 4, 2),
              at('large156', 0, 10, 4, 3),
              at('large157', 0, 13, 2, 3),
              at('large161', 2, 13, 2, 2),
            ),
            pos(
              'moretile',
              0,
              32,
              4,
              at('large158', 0, 0, 4, 2),
              at('large159', 0, 2, 4, 3),
              at('large160', 0, 5, 4, 3),
            ),
          ],
        },
        desktop: {
          sections: [
            pos(
              'largetil',
              0,
              0,
              4,
              at('large140', 0, 0, 2, 3),
              at('large141', 2, 0, 2, 3),
              at('large142', 0, 3, 2, 3),
              at('large143', 2, 3, 2, 3),
              at('large144', 0, 6, 4, 3),
              at('large145', 0, 9, 2, 2),
              at('large146', 2, 9, 2, 2),
              at('large147', 0, 11, 4, 2),
            ),
            pos(
              'othertil',
              4,
              0,
              4,
              at('large150', 0, 0, 2, 3),
              at('large151', 2, 0, 2, 3),
              at('large152', 0, 3, 2, 3),
              at('large153', 2, 3, 2, 3),
              at('large156', 0, 6, 4, 3),
              at('large154', 0, 9, 4, 2),
              at('large155', 0, 11, 4, 2),
              at('large157', 0, 13, 2, 3),
              at('large161', 2, 13, 2, 2),
            ),
            pos(
              'smalltil',
              8,
              0,
              4,
              ...SMALL.map((id, x) => at(`small${id}`, x, 0, 1, 1)),
              ...SMALL.map((id, x) => at(`named${id}`, x, 1, 1, 1)),
              at('small157', 0, 2, 1, 1),
              at('small199', 1, 2, 1, 1),
              at('named157', 2, 2, 1, 1),
              at('small150', 3, 2, 1, 1),
            ),
            pos(
              'moretile',
              8,
              3,
              4,
              at('large158', 0, 0, 4, 2),
              at('large159', 0, 2, 4, 3),
              at('large160', 0, 5, 4, 3),
            ),
          ],
        },
      },
    },
  ],
}
