/** Bound devices whose state is unknown (planning#1465): the card keeps its commands. */
import { DeviceRole } from '@dominevo/types'
import { coverRoleSpec } from '../scenes/cover/model'
import type { AlarmCardModel } from '../scenes/alarm/model'
import type { ClimateCardModel } from '../scenes/climate/model'
import type { CoverCardModel } from '../scenes/cover/model'
import type { LightCardModel } from '../scenes/light/model'
import type { LockCardModel } from '../scenes/lock/model'
import type { RobotCardModel } from '../scenes/robot/model'
import { CLIMATE_FIXTURES } from './climate'
import { alarmFixtures } from './alarm'
import { lightFixtures } from './light'
import { lockFixtures } from './lock'
import { robotFixtures } from './robot'
import { coverFixtures } from './cover'

export interface UnknownStateFixtures {
  readonly lock: LockCardModel
  readonly light: LightCardModel
  readonly cover: CoverCardModel
  readonly climate: ClimateCardModel
  readonly alarm: AlarmCardModel
  readonly vacuum: RobotCardModel
}

function first<T>(items: readonly T[], what: string): T {
  const item = items[0]
  if (item === undefined) throw new Error(`no ${what} fixture`)
  return item
}

export function unknownStateFixtures(): UnknownStateFixtures {
  const lock = first(lockFixtures(), 'lock').model
  const light = first(lightFixtures(), 'light').model
  const cover = first(coverFixtures(), 'cover').model
  const climate = first(CLIMATE_FIXTURES, 'climate').model
  const alarm = first(alarmFixtures(), 'alarm').model
  const vacuum = first(
    robotFixtures().filter((f) => !f.model.mower),
    'vacuum',
  ).model
  return {
    lock: { ...lock, activity: 'unknown', since: null, door: null, doorOpen: false },
    light: { ...light, on: null, since: null, brightness: null, color: null, timer: null },
    cover: {
      ...cover,
      spec: coverRoleSpec(DeviceRole.CoverShutter),
      position: null,
      state: null,
      positionable: true,
      tilt: null,
      since: null,
      unknown: true,
    },
    climate: {
      ...climate,
      on: false,
      activity: 'unknown',
      action: null,
      since: null,
      current: null,
      humidity: null,
      target: null,
      range: null,
      mode: null,
      fan: null,
      swing: null,
      swingHorizontal: null,
      preset: null,
      unknown: true,
    },
    alarm: {
      ...alarm,
      activity: 'unknown',
      mode: null,
      since: null,
      modes: ['home', 'away', 'night'],
      codeRequired: null,
    },
    vacuum: { ...vacuum, activity: 'unknown', since: null, suction: null, progress: null },
  }
}
