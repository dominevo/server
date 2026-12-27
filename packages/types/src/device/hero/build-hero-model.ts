/**
 * `buildHeroModel` — the ONE pure function behind every device hero (D1023).
 * The admin device page, the admin quick-detail dialog and the viewer's device
 * screen all draw what it returns; none of them decides anything.
 *
 * Inputs are the device, the caps it is bound to (`getBindings`, per device —
 * never the global cap list, D12), its features and one raw slice per cap. A
 * slice that is missing or does not parse is "not answered": unknown is never
 * off (D315/D393), a heater whose switch has not reported renders `unknown`.
 */
import { BatteryStatusSchema } from '../../capabilities/battery.cap.js'
import type { PersonalDeviceMovement } from '../../capabilities/personal-device-app.cap.js'
import type { SwitchOptions } from '../../capabilities/switch.cap.js'
import { RunningStateStatusSchema } from '../../capabilities/running-state.cap.js'
import type { ReadingQuantity } from '../../units/quantity.js'
import { isSiren, isSwitchLight } from '../device-kind.js'
import { DeviceRole, DeviceType } from '../device-type.js'
import type { HeroContext, HeroFragment, StateReading, StateSource } from './hero-fragment.js'
import { HERO_CAP_CONTRIBUTIONS } from './hero-contributions.js'
import { resolveHeroLayout } from './hero-layout.js'
import { resolveHeroLook } from './hero-look.js'
import { resolveHeroSceneId, type HeroScene } from './hero-scene.js'
import type {
  HeroBackground,
  HeroBadge,
  HeroConsumptionSlot,
  HeroFact,
  HeroModel,
  HeroProvenance,
  HeroRow,
  HeroSideTile,
  HeroSideTiles,
} from './hero-model.js'
import { HERO_SCENE_ROW_IDS, HERO_SIDE_TILES_MAX } from './hero-model.js'
import {
  commandedPageParts,
  type HeroPageAnswers,
  type HeroPageKind,
  heroPageParts,
} from './hero-page-parts.js'
import { ROW_READING_FACT_IDS } from './hero-row.js'
import type { HeroState, StateLook } from './hero-state.js'
import type { TileStateReading } from '../tile/tile-identity.js'
import {
  emptyMeasurement,
  measurementFitsRole,
  orderedMeasurements,
  type HeroMeasurement,
} from './hero-measurement.js'
import { resolveOwnPower } from './own-power.js'
import { tileIdentityOf } from '../tile/tile-identity.js'
import { tileShadeOf, type TileShade } from '../tile/tile-shade.js'
import { heroThermalOfDevice } from '../tile/device-thermal.js'
import {
  heroEnglish,
  type Draft,
  type HeroPhrase,
  NOT_REPORTED_PHRASE,
  heroPhrase,
  heroValue,
} from './hero-draft.js'

export interface HeroModelInput {
  readonly device: {
    readonly id: number
    readonly type: string
    readonly role: string | null
    readonly name: string
    readonly online: boolean
    /** The integration or brand the device comes from ("Midea"); drawn as a chip when known. */
    readonly integration?: string | null
    /** What a numeric-sensor measures; names the unit its reading shows. */
    readonly quantity?: ReadingQuantity | null
  }
  /** Kebab cap names the device is bound to. */
  readonly caps: readonly string[]
  /** The methods each cap's bound provider implements; a cap that is absent did not say. */
  readonly implementedMethods?: Readonly<Record<string, readonly string[]>>
  readonly features: readonly string[]
  /** Raw runtime slice per cap name; absent = not answered. */
  readonly slices: Readonly<Record<string, unknown>>
  readonly now: number
  /** Saved remote commands; `null` = not known (the button still shows). */
  readonly remoteCommands: number | null
  /** Whether the session may act on the device; the model lists what it must hide. */
  readonly access: { readonly canActuate: boolean }
  /** The `switch` provider's `getOptions` answer; absent = not asked (a plain on/off switch). */
  readonly switchOptions?: SwitchOptions
  /** `power-source.getStatus().switchSettable`; absent or `null` = not known (on / off stay). */
  readonly powerSupplySettable?: boolean | null
  /** Where a personal device is against its stays; absent = not asked or not answered. */
  readonly movement?: PersonalDeviceMovement
  /** What the device's page needs beside the slices (planning#1422); each absent answer leaves its part out. */
  readonly page?: HeroPageAnswers
}

/** The first source with a known answer wins. */
const STATE_SOURCE_ORDER: readonly StateSource[] = [
  'media-player',
  'dishwasher',
  'lock-control',
  'alarm-panel',
  'vacuum-control',
  'lawn-mower-control',
  'fan-control',
  'pet-feeder',
  'pet-fountain',
  'automation-control',
  'script-runner',
  'event-emitter',
  'running-state',
  'workload',
  'switch',
  'contact',
  'group-active',
  'cover',
  'valve',
  'humidifier',
  'brightness',
  'smoke',
  'flood',
  'gas',
  'tamper',
  'vibration',
  'doorbell',
  'motion',
  'presence',
  'update',
  'weather',
  'image',
  'control',
  'meter',
  'binary',
  'button',
  'climate-control',
  'sensor',
]

const STATE_TEXT: Readonly<Record<HeroState, HeroPhrase>> = {
  on: heroPhrase('build.stateText.on', 'On'),
  off: heroPhrase('build.stateText.off', 'Off'),
  running: heroPhrase('build.stateText.running', 'Running'),
  idle: heroPhrase('build.stateText.idle', 'Idle'),
  standby: heroPhrase('build.stateText.standby', 'Standby'),
  alert: heroPhrase('build.stateText.alert', 'Alert'),
  offline: heroPhrase('build.stateText.offline', 'Offline'),
  unknown: NOT_REPORTED_PHRASE,
}

function pickReading(readings: readonly StateReading[]): StateReading | null {
  // A tripped alarm is never hidden behind a calmer reading of the same device.
  for (const source of STATE_SOURCE_ORDER) {
    const alarm = readings.find((r) => r.source === source && r.state === 'alert')
    if (alarm !== undefined) return alarm
  }
  for (const source of STATE_SOURCE_ORDER) {
    const found = readings.find((r) => r.source === source && r.state !== 'unknown')
    if (found !== undefined) return found
  }
  return null
}

function runningOf(input: HeroModelInput): boolean | null | undefined {
  if (!input.caps.includes('running-state')) return undefined
  const parsed = RunningStateStatusSchema.safeParse(input.slices['running-state'])
  return parsed.success ? parsed.data.running : null
}

/**
 * What an online device without a state says. A personal device whose position nobody knows says its
 * charge, or that it is online: a dash would read as a device that does not answer. The state stays
 * `unknown`, because a personal device that is "on" reads as home.
 */
function unreadTitle(input: HeroModelInput): HeroPhrase {
  if (input.device.type !== DeviceType.PersonalDevice) return STATE_TEXT.unknown
  const battery = BatteryStatusSchema.safeParse(input.slices['battery'])
  const level = battery.success && input.caps.includes('battery') ? battery.data.level : null
  return level === null
    ? heroPhrase('build.personal.online', 'Online')
    : heroPhrase('core.battery.badge.label.else', 'Battery {level}%', { level: String(level) })
}

function stateOf(
  input: HeroModelInput,
  readings: readonly StateReading[],
): {
  readonly state: HeroState
  readonly assumed: boolean
  readonly title: HeroPhrase
} {
  if (!input.device.online) return { state: 'offline', assumed: false, title: STATE_TEXT.offline }
  const picked = pickReading(readings)
  if (picked === null) return { state: 'unknown', assumed: false, title: unreadTitle(input) }
  // A heater that is switched off draws nothing: a quiet meter is "off", not "idle".
  const switchOff = readings.some((r) => r.source === 'switch' && r.state === 'off')
  if (picked.source === 'running-state' && picked.state === 'idle' && switchOff) {
    return { state: 'off', assumed: false, title: STATE_TEXT.off }
  }
  return {
    state: picked.state,
    assumed: picked.assumed,
    title: picked.title ?? STATE_TEXT[picked.state],
  }
}

function provenanceOf(cap: string, fragment: HeroFragment): readonly HeroProvenance[] {
  const ids: string[] = []
  if (fragment.reading !== undefined) ids.push('state')
  if (fragment.ownPower !== undefined) ids.push('own-power')
  if (fragment.timedRun !== undefined) ids.push('timed-run')
  if (fragment.powerSupply !== undefined) ids.push('power-supply')
  if (fragment.consumption !== undefined) ids.push('consumption')
  if (fragment.consumables !== undefined) ids.push('consumables')
  if (fragment.facts !== undefined && fragment.facts.length > 0) ids.push('facts')
  if (fragment.tiles !== undefined) ids.push('side-tiles')
  if (fragment.scene !== undefined) ids.push('scene')
  if (fragment.remote !== undefined) ids.push('remote')
  if (fragment.faults !== undefined) ids.push('faults')
  for (const badge of fragment.badges ?? []) ids.push(badge.id)
  for (const row of fragment.rows ?? []) ids.push(row.id)
  return ids.map((partId) => ({ partId, cap }))
}

function consumptionOf(fragments: readonly HeroFragment[]): Draft<HeroConsumptionSlot> | null {
  let best: {
    readonly priority: number
    readonly slot: Draft<HeroConsumptionSlot>
  } | null = null
  for (const fragment of fragments) {
    const c = fragment.consumption
    if (c !== undefined && (best === null || c.priority > best.priority)) best = c
  }
  return best === null ? null : best.slot
}

function tilesOf(
  fragments: readonly HeroFragment[],
  side: 'left' | 'right',
): Draft<HeroSideTile>[] {
  const own = fragments
    .filter((f) => f.tilesFallback !== true)
    .flatMap((f) => f.tiles?.[side] ?? [])
  const shown =
    own.length > 0
      ? own
      : fragments.filter((f) => f.tilesFallback === true).flatMap((f) => f.tiles?.[side] ?? [])
  return shown.slice(0, HERO_SIDE_TILES_MAX)
}

/** The foot button that opens the history, named for what the device keeps. */
function historyLabelOf(type: string): HeroPhrase {
  switch (type) {
    case DeviceType.Washer:
    case DeviceType.Dryer:
    case DeviceType.Dishwasher:
      return heroPhrase('build.historyLabelOf.deviceTypeDishwasher', 'Cycles')
    case DeviceType.PetFeeder:
      return heroPhrase('build.historyLabelOf.deviceTypePetFeeder', 'Meals')
    case DeviceType.Lock:
      return heroPhrase('build.historyLabelOf.deviceTypeLock', 'Access')
    default:
      return heroPhrase('build.historyLabelOf.else', 'History')
  }
}

/**
 * A sensor that measures exactly ONE thing is drawn as that reading. Two measuring
 * caps (a temperature and a humidity on one device) keep today's card. An offline
 * device keeps the measurement but with NO value: its last reading is no longer
 * current, so the card draws its normal self with an empty "—" (D393), never a
 * stale number and never a 0.
 */
function measurementOf(
  input: HeroModelInput,
  fragments: readonly HeroFragment[],
): Draft<HeroMeasurement> | undefined {
  if (input.device.type !== DeviceType.Sensor) return undefined
  const measured = fragments.flatMap((f) => (f.measurement === undefined ? [] : [f.measurement]))
  const only = measured.length === 1 ? measured[0] : undefined
  if (only === undefined || !measurementFitsRole(only, input.device.role)) return undefined
  return input.device.online ? only : emptyMeasurement(only.quantity)
}

/**
 * Every measurement of a device, the role's own first. A sensor draws them as its
 * card; any other device (a fan with a temperature and a humidity binding) carries
 * them for a secondary readout under its own controls. An offline device keeps them
 * all but empty, like the single one. Absent for a device that measures nothing.
 */
function measurementsOf(
  input: HeroModelInput,
  fragments: readonly HeroFragment[],
): Draft<HeroMeasurement>[] | undefined {
  const measured = fragments.flatMap((f) => [
    ...(f.measurement === undefined ? [] : [f.measurement]),
    ...(f.measurements ?? []),
  ])
  const ordered = orderedMeasurements(measured, input.device.role)
  if (ordered.length === 0) return undefined
  return input.device.online ? ordered : ordered.map((m) => emptyMeasurement(m.quantity))
}

/**
 * The mode a climate device's own cap reports, ahead of any other cap's: a window contact on the same
 * device says open or closed, which is not what the thermostat is set to (planning#1639).
 */
function ownClimateModeOf(
  role: string | null,
  type: string,
  fragments: readonly HeroFragment[],
): HeroScene['mode'] {
  if (tileIdentityOf(type, role).kind !== 'climate') return null
  return fragments.find((f) => f.tileState?.kind === 'climate')?.scene?.mode ?? null
}

function sceneOf(role: string | null, type: string, fragments: readonly HeroFragment[]): HeroScene {
  const parts = fragments.flatMap((f) => (f.scene === undefined ? [] : [f.scene]))
  return {
    id: resolveHeroSceneId(role, type),
    mode:
      ownClimateModeOf(role, type, fragments) ??
      parts.find((p) => p.mode !== undefined)?.mode ??
      null,
    level: parts.find((p) => p.level !== undefined)?.level ?? null,
  }
}

/**
 * The tile state the hero carries: a reading of the device's own kind before one another cap brings
 * (an air-quality sensor bound to a heat pump), whatever the order the caps are listed in.
 */
function tileStateReadingOf(
  type: string,
  role: string | null,
  fragments: readonly HeroFragment[],
): TileStateReading | undefined {
  const { kind } = tileIdentityOf(type, role)
  const readings = fragments.flatMap((f) => (f.tileState === undefined ? [] : [f.tileState]))
  return readings.find((r) => r.kind === kind) ?? readings[0]
}

/**
 * A hero that names its tile state draws the tile's tone and animation (planning#1282,
 * operator: one table): the scene card and a tile of the same device never disagree.
 * The icon and the backdrop stay the hero's own.
 */
function adoptTileLook(
  look: StateLook,
  type: string,
  role: string | null,
  reading: TileStateReading | undefined,
  shade: TileShade,
): StateLook {
  if (reading === undefined) return look
  // A reading about another kind (an air-quality cap on a heat pump) is not this device's tile state.
  if (reading.kind !== tileIdentityOf(type, role).kind) return look
  if (shade.look === null) return look
  return { ...look, tone: shade.tone, animation: shade.look.animation }
}

/** Levels that mean nothing while their light is off: a light's brightness. */
const POWER_FOLLOWING_SLIDER_IDS: ReadonlySet<string> = new Set(['brightness.level'])

/**
 * Whether the light itself reads off: its own `switch`, the reading the list row mutes on too.
 * Never the device's overall state, which another cap may carry (a closed contact, a quiet
 * running-state) while the light is on. A switch that has not reported, a light with no switch
 * and an offline device are not "off" (D315).
 */
function lightReadsOff(readings: readonly StateReading[], state: HeroState): boolean {
  if (state === 'offline') return false
  return readings.some((r) => r.source === 'switch' && r.state === 'off')
}

/** A light that is off keeps the level it last had, marked `inactive` so it is not drawn as lit. */
function withInactiveLevels(rows: readonly Draft<HeroRow>[], lightOff: boolean): Draft<HeroRow>[] {
  if (!lightOff) return [...rows]
  return rows.map((r) => ({
    ...r,
    controls: r.controls.map((c) =>
      c.kind === 'slider' && c.value !== null && POWER_FOLLOWING_SLIDER_IDS.has(c.id)
        ? { ...c, inactive: true }
        : c,
    ),
  }))
}

const APPLIANCE_TYPES: ReadonlySet<string> = new Set([
  DeviceType.Dishwasher,
  DeviceType.Washer,
  DeviceType.Dryer,
])

/** The kinds whose page has parts of its own; every other kind is told by its rows. */
function pageKindOf(type: string, role: string | null): HeroPageKind {
  if (isSiren(type, role)) return 'siren'
  if (type === DeviceType.Light || isSwitchLight(type, role)) return 'light'
  if (type === DeviceType.Fan || (type === DeviceType.Switch && role === DeviceRole.SwitchFan))
    return 'fan'
  if (type === DeviceType.Lock) return 'lock'
  if (type === DeviceType.Climate) return 'climate'
  if (APPLIANCE_TYPES.has(type)) return 'appliance'
  if (type === DeviceType.MediaPlayer) return 'media'
  if (type === DeviceType.AlarmPanel) return 'alarm'
  return type === DeviceType.Control ? 'control' : null
}

export function buildHeroModel(input: HeroModelInput): Draft<HeroModel> {
  const { device } = input
  const ctx: HeroContext = {
    deviceId: device.id,
    type: device.type,
    role: device.role,
    features: input.features,
    now: input.now,
    running: runningOf(input),
    remoteCommands: input.remoteCommands,
    caps: input.caps,
    ...(input.implementedMethods !== undefined
      ? { implementedMethods: input.implementedMethods }
      : {}),
    quantity: device.quantity ?? null,
    ...(input.switchOptions !== undefined ? { switchOptions: input.switchOptions } : {}),
    ...(input.powerSupplySettable !== undefined
      ? { powerSupplySettable: input.powerSupplySettable }
      : {}),
    ...(input.movement !== undefined ? { movement: input.movement } : {}),
  }
  const contributed = HERO_CAP_CONTRIBUTIONS.filter((c) => input.caps.includes(c.cap)).map((c) => ({
    cap: c.cap,
    fragment: c.contribute(input.slices[c.cap], ctx),
  }))
  const fragments = contributed.map((c) => c.fragment)

  const readings = fragments.flatMap((f) => (f.reading === undefined ? [] : [f.reading]))
  const measurement = measurementOf(input, fragments)
  const measurements = measurementsOf(input, fragments)
  const { state, assumed, title } = stateOf(input, readings)
  const scene = sceneOf(device.role, device.type, fragments)
  const tileState = tileStateReadingOf(device.type, device.role, fragments)
  const thermal = heroThermalOfDevice({
    type: device.type,
    role: device.role,
    online: device.online,
    caps: input.caps,
    slices: input.slices,
  })
  const shade = tileShadeOf({
    identity: tileIdentityOf(device.type, device.role),
    hero: state,
    reading: tileState,
    mode: scene.mode,
  })
  const doing = state === 'offline' ? undefined : fragments.find((f) => f.icon !== undefined)?.icon
  const stateLook = adoptTileLook(
    resolveHeroLook(device.role, device.type, state, scene.mode),
    device.type,
    device.role,
    tileState,
    shade,
  )
  const look: StateLook = doing === undefined ? stateLook : { ...stateLook, icon: doing }

  const artworkUrl = fragments.find((f) => f.artworkUrl !== undefined)?.artworkUrl
  const background: HeroBackground =
    artworkUrl === undefined || state === 'offline'
      ? { kind: 'state', token: look.background, animation: look.animation }
      : {
          kind: 'artwork',
          url: artworkUrl,
          fallback: { token: look.background, animation: look.animation },
        }

  const allRows = fragments.flatMap((f) => f.rows ?? [])
  const laidOut: Draft<HeroRow>[] = resolveHeroLayout(device.type, device.role).rows.flatMap(
    (id) => {
      // A kind may repeat (one row per circuit of a heat pump), in the order the cap listed them.
      return allRows
        .filter((r) => r.id === id)
        .map(
          (r): Draft<HeroRow> => (HERO_SCENE_ROW_IDS.has(r.id) ? { ...r, placement: 'scene' } : r),
        )
    },
  )

  const rows = withInactiveLevels(laidOut, lightReadsOff(readings, state))

  const ownPower = resolveOwnPower(
    fragments.flatMap((f) => (f.ownPower === undefined ? [] : [f.ownPower])),
  )
  const timedRun = fragments.find((f) => f.timedRun !== undefined)?.timedRun ?? null
  const powerSupply = fragments.find((f) => f.powerSupply !== undefined)?.powerSupply ?? null
  const remote = fragments.find((f) => f.remote !== undefined)?.remote ?? null
  const integration = device.integration?.trim() ?? ''
  const badges: Draft<HeroBadge>[] = [
    ...(integration === ''
      ? []
      : [
          {
            id: 'integration' as const,
            icon: 'plug' as const,
            tone: 'muted' as const,
            value: null,
            label: heroValue(integration),
          },
        ]),
    ...fragments.flatMap((f) => f.badges ?? []),
  ]

  const headline =
    state === 'offline' || state === 'unknown'
      ? undefined
      : fragments.find((f) => f.title !== undefined)?.title
  // A fact that repeats the headline would read twice in the status line, unless it
  // IS the measurement: the row trails that fact (a client that paints only trailing).
  const readingIds = new Set<HeroFact['id']>(ROW_READING_FACT_IDS)
  const facts: Draft<HeroFact>[] = fragments
    .flatMap((f) => f.facts ?? [])
    .filter(
      (f) =>
        headline === undefined ||
        heroEnglish(f.text) !== heroEnglish(headline) ||
        readingIds.has(f.id),
    )
  const sideTiles: Draft<HeroSideTiles> = {
    left: tilesOf(fragments, 'left'),
    right: tilesOf(fragments, 'right'),
  }

  const caption =
    state === 'offline' || state === 'unknown'
      ? undefined
      : fragments.find((f) => f.caption !== undefined)?.caption

  const oscillation = fragments.flatMap((f) => f.oscillation ?? [])

  const faults = fragments.find((f) => f.faults !== undefined)?.faults
  const offlineSince =
    state === 'offline'
      ? fragments.find((f) => f.offlineSince !== undefined)?.offlineSince
      : undefined

  const page = heroPageParts(pageKindOf(device.type, device.role), {
    deviceId: device.id,
    type: device.type,
    role: device.role,
    caps: input.caps,
    features: input.features,
    slices: input.slices,
    quantity: device.quantity ?? null,
    answers: input.page ?? {},
    ...(input.implementedMethods === undefined
      ? {}
      : { implementedMethods: input.implementedMethods }),
    ...(input.switchOptions === undefined ? {} : { switchOptions: input.switchOptions }),
  })

  const gated: string[] = []
  if (!input.access.canActuate) {
    gated.push(...commandedPageParts(page))
    if (ownPower !== null) gated.push('own-power')
    if (timedRun !== null) gated.push('timed-run')
    if (powerSupply !== null) gated.push('power-supply')
    if (remote !== null) gated.push('remote')
    for (const row of rows) if (row.controls.length > 0) gated.push(row.id)
  }

  return {
    deviceId: device.id,
    type: device.type,
    role: device.role,
    name: device.name,
    state,
    stateAssumed: assumed,
    ...(tileState === undefined ? {} : { tileState }),
    ...(thermal === undefined ? {} : { thermal }),
    look,
    lit: shade.lit,
    background,
    scene,
    facts,
    sideTiles,
    title: headline ?? title,
    ...(caption === undefined ? {} : { caption }),
    badges,
    remote,
    historyLabel: historyLabelOf(device.type),
    consumables: fragments.find((f) => f.consumables !== undefined)?.consumables ?? null,
    consumption: consumptionOf(fragments),
    ownPower,
    timedRun,
    powerSupply,
    rows,
    ...(measurement === undefined ? {} : { measurement }),
    ...(measurements === undefined ? {} : { measurements }),
    ...(oscillation.length === 0 || state === 'offline' ? {} : { oscillation }),
    ...(faults === undefined ? {} : { faults }),
    ...(offlineSince === undefined ? {} : { offlineSince }),
    ...(Object.keys(page).length === 0 ? {} : { page }),
    gated,
    provenance: contributed.flatMap((c) => provenanceOf(c.cap, c.fragment)),
  }
}
