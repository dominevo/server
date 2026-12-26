/**
 * What ONE capability adds to a hero (D1023), and the context it reads.
 * Contributions return a fragment; `buildHeroModel` merges the fragments.
 */
import type { PersonalDeviceMovement } from '../../capabilities/personal-device-app.cap.js'
import type { SwitchOptions } from '../../capabilities/switch.cap.js'
import type { ReadingQuantity } from '../../units/quantity.js'
import type {
  HeroBadge,
  HeroConsumablesSlot,
  HeroConsumptionSlot,
  HeroFact,
  HeroFault,
  HeroOscillationAxis,
  HeroOwnPowerSlot,
  HeroPowerSupplySlot,
  HeroRemoteSlot,
  HeroRow,
  HeroSideTile,
  HeroTimedRunSlot,
} from './hero-model.js'
import type { VocabIcon } from './cap-vocabulary-icon.js'
import type { HeroMeasurement } from './hero-measurement.js'
import type { HeroSceneMode } from './hero-scene.js'
import type { HeroState } from './hero-state.js'
import { type Draft, type HeroPhrase } from './hero-draft.js'
import type { TileStateReading } from '../tile/tile-identity.js'
/** Which cap a state reading comes from; `STATE_SOURCE_ORDER` ranks them. */
export type StateSource =
  | 'media-player'
  | 'dishwasher'
  | 'lock-control'
  | 'alarm-panel'
  | 'vacuum-control'
  | 'lawn-mower-control'
  | 'fan-control'
  | 'pet-feeder'
  | 'pet-fountain'
  | 'automation-control'
  | 'script-runner'
  | 'event-emitter'
  | 'running-state'
  | 'workload'
  | 'switch'
  | 'contact'
  | 'group-active'
  | 'cover'
  | 'valve'
  | 'humidifier'
  | 'brightness'
  | 'smoke'
  | 'flood'
  | 'gas'
  | 'tamper'
  | 'vibration'
  | 'doorbell'
  | 'motion'
  | 'presence'
  | 'update'
  | 'weather'
  | 'image'
  | 'control'
  | 'meter'
  | 'binary'
  | 'button'
  | 'climate-control'
  | 'sensor'

export interface StateReading {
  readonly source: StateSource
  readonly state: HeroState
  /** The state is the driver's own bookkeeping, not a reading. */
  readonly assumed: boolean
  /**
   * The words for the state when the generic ones ("On", "Off") would mislead:
   * a lock is "Locked", an alarm "Armed away". Absent = the state's own words.
   */
  readonly title?: HeroPhrase
}

export interface HeroContext {
  readonly deviceId: number
  readonly type: string
  /** The device's role: with the type, which thing it is (D1033). */
  readonly role: string | null
  readonly features: readonly string[]
  readonly now: number
  /** The `running-state` reading: `undefined` = not bound or not answered, `null` = unknown. */
  readonly running: boolean | null | undefined
  /** Saved remote commands; `null` = not known. */
  readonly remoteCommands: number | null
  /** The caps the device is bound to: a contribution that overlaps another cap's fact yields to it. */
  readonly caps: readonly string[]
  /**
   * Which methods the bound provider of a cap implements (`getBindings`, per device). A cap that is
   * absent did not say: every command its state calls for is offered.
   */
  readonly implementedMethods?: Readonly<Record<string, readonly string[]>>
  /** What a numeric-sensor measures (stored at adopt); `null`/absent = unknown, the number shows bare. */
  readonly quantity?: ReadingQuantity | null
  /**
   * The `switch` provider's `getOptions` answer. Absent = not asked: a plain on/off switch.
   * `supportsSetState: false` (a switch that only reports) offers no on/off.
   */
  readonly switchOptions?: SwitchOptions
  /**
   * Whether the switch that powers the device can be set (`power-source.getStatus().switchSettable`).
   * Absent or `null` = not known, on / off stay; `false` withdraws power on / off (D1058).
   */
  readonly powerSupplySettable?: boolean | null
  /**
   * Where a personal device is against its stays (`personal-device-app.getMovement`). Absent = not
   * asked or not answered: the hero then says nothing about where, never "unknown location".
   */
  readonly movement?: PersonalDeviceMovement
}

export interface HeroFragment {
  readonly reading?: StateReading
  /** The tile state this cap knows and the eight hero states cannot say; the first fragment that names one wins. */
  readonly tileState?: TileStateReading
  /** The icon of what the device is doing now, when its state alone does not tell (a bolt opening, a bolt closing). */
  readonly icon?: VocabIcon
  /** A way to switch the device's OWN power. The resolver picks one. */
  readonly ownPower?: Draft<HeroOwnPowerSlot>
  readonly timedRun?: Draft<HeroTimedRunSlot>
  readonly powerSupply?: Draft<HeroPowerSupplySlot>
  /** A consumption value; the highest `priority` wins (power over a running state). */
  readonly consumption?: {
    readonly priority: number
    readonly slot: Draft<HeroConsumptionSlot>
  }
  readonly consumables?: Draft<HeroConsumablesSlot>
  readonly remote?: Draft<HeroRemoteSlot>
  readonly badges?: readonly Draft<HeroBadge>[]
  /** The oscillation axes of a fan, in the order the cap lists them. */
  readonly oscillation?: readonly Draft<HeroOscillationAxis>[]
  readonly rows?: readonly Draft<HeroRow>[]
  readonly artworkUrl?: string
  /** Facts for the top line, in the order the cap wants them read. */
  readonly facts?: readonly Draft<HeroFact>[]
  /** Tiles beside the scene; the builder keeps the first two of each side. */
  readonly tiles?: {
    readonly left?: readonly Draft<HeroSideTile>[]
    readonly right?: readonly Draft<HeroSideTile>[]
  }
  /** The tiles are a fallback: a side keeps them only when no other cap put a tile there. */
  readonly tilesFallback?: boolean
  /** What the scene is doing, when this cap knows. The first fragment that names a field wins. */
  /** What the hero's headline says instead of the state word (a mode, a reading). The first fragment that names one wins; offline and unknown are never overridden. */
  readonly title?: HeroPhrase
  /** The scene's top line when it says more than the title ("Cooling · fan Auto"); the first fragment that names one wins. */
  readonly caption?: HeroPhrase
  readonly scene?: { readonly mode?: HeroSceneMode; readonly level?: number }
  /** This cap's single reading, when a sensor that measures only it is drawn as that reading. */
  readonly measurement?: Draft<HeroMeasurement>
  /**
   * A cap with several readings in one slice (air quality) contributes one measurement
   * PER present field. They join the sensor's `measurements` list; they never make the
   * single `measurement` (that stays one-cap, one-quantity).
   */
  readonly measurements?: readonly Draft<HeroMeasurement>[]
  /** The faults the device raises, the principal first; `[]` = it answered none, absent = not known. */
  readonly faults?: readonly Draft<HeroFault>[]
  /** Epoch ms of the moment the device went offline; absent = online, or not known. */
  readonly offlineSince?: number
}
