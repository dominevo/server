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
import { applianceFixtures } from './appliance'
import { fanFixtures } from './fan'
import { heaterFixtures } from './heater'
import { humidifierFixtures } from './humidifier'
import { mediaFixtures } from './media'
import { petFeederFixtures } from './pet'
import { plugFixtures } from './plug'
import { valveFixtures } from './valve'
import { waterHeaterFixtures } from './water-heater'
import { automationFixtures, scriptFixtures } from './wave-e'
import type { AutomationCardModel, ScriptCardModel } from '../scenes/action/model'
import type { ApplianceCardModel } from '../scenes/appliance/model'
import type { FanCardModel } from '../scenes/fan/model'
import type { HeaterCardModel } from '../scenes/heater/model'
import type { HumidifierCardModel } from '../scenes/humidifier/model'
import type { MediaCardModel } from '../scenes/media/model'
import type { PetFeederCardModel } from '../scenes/pet/model'
import type { PlugCardModel } from '../scenes/plug/model'
import type { ValveCardModel } from '../scenes/valve/model'
import type { WaterHeaterCardModel } from '../scenes/water-heater/model'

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
      tone: 'muted',
      lit: false,
      dial: 'stretch',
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

export interface UnknownStateMoreFixtures {
  readonly plug: PlugCardModel
  readonly heater: HeaterCardModel
  readonly valve: ValveCardModel
  readonly fan: FanCardModel
  readonly humidifier: HumidifierCardModel
  readonly waterHeater: WaterHeaterCardModel
  readonly media: MediaCardModel
  readonly dishwasher: ApplianceCardModel
  readonly petFeeder: PetFeederCardModel
  readonly script: ScriptCardModel
  readonly automation: AutomationCardModel
}

/** The remaining actuating cards, from their first fixture, with the state taken away. */
export function unknownStateMoreFixtures(): UnknownStateMoreFixtures {
  const plug = first(plugFixtures(), 'plug').model
  const heater = first(heaterFixtures(), 'heater').model
  const valve = first(valveFixtures(), 'valve').model
  const fan = first(fanFixtures(), 'fan').model
  const humidifier = first(humidifierFixtures(), 'humidifier').model
  const waterHeater = first(waterHeaterFixtures(), 'water heater').model
  const media = first(mediaFixtures(), 'media').model
  const dish = first(applianceFixtures('dish'), 'dishwasher').model
  const feeder = first(petFeederFixtures(), 'pet feeder').model
  const script = first(scriptFixtures(), 'script').model
  const automation = first(automationFixtures(), 'automation').model
  return {
    plug: { ...plug, on: null, since: null, timer: null },
    heater: { ...heater, on: null, since: null, timer: null },
    valve: { ...valve, activity: 'unknown', since: null, position: null },
    fan: {
      ...fan,
      on: null,
      since: null,
      timer: null,
      speed: null,
      presets: [],
      preset: null,
      oscillating: null,
      axes: null,
      direction: null,
    },
    humidifier: {
      ...humidifier,
      activity: 'unknown',
      since: null,
      currentHumidity: null,
      targetHumidity: null,
      mode: null,
      modes: [],
      power: null,
      canPowerUnknown: true,
    },
    waterHeater: {
      ...waterHeater,
      activity: 'unknown',
      since: null,
      currentTemp: null,
      targetTemp: null,
      mode: null,
      modes: [],
      away: null,
      power: null,
      canOffUnknown: true,
    },
    media: {
      ...media,
      phase: 'unknown',
      since: null,
      artwork: 'blank',
      imageUrl: null,
      artCaption: null,
      title: null,
      subtitle: null,
      power: { on: null },
      volume: { level: null, muted: false, mutable: true, muteReadback: false, bounds: null },
      source: null,
      sources: [],
      seek: null,
      transport: { previous: true, next: true, stop: true, blind: true },
      playback: null,
    },
    dishwasher: {
      ...dish,
      phase: 'unknown',
      phaseLabel: null,
      since: null,
      power: { on: null },
      program: null,
      controls: { start: true, pause: true, resume: true, stop: true },
      remainingMinutes: null,
      endsAt: null,
      progress: null,
      startBlocked: null,
      errorLabel: null,
      timer: null,
    },
    petFeeder: {
      ...feeder,
      activity: 'unknown',
      since: null,
      fault: null,
      foodLevel: null,
      hoppers: null,
      bowl: null,
      bowlFull: false,
      lowFood: false,
      powerNote: null,
      canMarkRefilled: false,
      settings: { childLock: null, light: null, feedSound: null, volume: null },
    },
    script: { ...script, running: null, lastRun: null, lastError: null },
    automation: { ...automation, enabled: null, lastTriggered: null, lastError: null },
  }
}
