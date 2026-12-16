import { DeviceFeature, DeviceRole, DeviceType } from '../../device-type.js'
import { buildHeroModel } from '../../hero/build-hero-model.js'
import type { Draft } from '../../hero/hero-draft.js'
import type { HeroModel } from '../../hero/hero-model.js'

export const NOW = 1_700_000_000_000

export interface TileFixture {
  readonly label: string
  readonly type: string
  readonly role: string | null
  readonly caps: readonly string[]
  readonly features: readonly string[]
  readonly slices: Record<string, unknown>
  readonly online?: boolean
  readonly canActuate?: boolean
}

const fx = (
  label: string,
  type: string,
  caps: readonly string[],
  slices: Record<string, unknown>,
  o: Partial<TileFixture> = {},
): TileFixture => ({
  label,
  type,
  role: null,
  caps,
  features: [],
  slices,
  ...o,
})

const cover = (state: string, position: number) => ({
  cover: { state, position, tiltPosition: null, lastChangedAt: 0 },
})
const alarm = (state: string, extra: object = {}) => ({
  'alarm-panel': {
    state,
    availableModes: ['home', 'away', 'night'],
    codeRequired: false,
    lastChangedAt: NOW,
    ...extra,
  },
})
const lock = (state: string) => ({
  'lock-control': { state, lastChangedAt: NOW },
})

export const TILE_FIXTURES: readonly TileFixture[] = [
  fx('light on', DeviceType.Light, ['switch', 'brightness'], {
    switch: { on: true, lastChangedAt: 1 },
    brightness: { level: 40, lastChangedAt: 1 },
  }),
  fx('switch off', DeviceType.Switch, ['switch'], {
    switch: { on: false, lastChangedAt: 1 },
  }),
  fx('siren sounding', DeviceType.Siren, ['switch'], {
    switch: { on: true, lastChangedAt: 1 },
  }),
  fx('lock locked', DeviceType.Lock, ['lock-control'], lock('locked')),
  fx('lock jammed', DeviceType.Lock, ['lock-control'], lock('jammed')),
  fx('lock locked, read-only', DeviceType.Lock, ['lock-control'], lock('locked'), {
    canActuate: false,
  }),
  fx('cover garage closed', DeviceType.Cover, ['cover'], cover('closed', 0), {
    role: DeviceRole.CoverGarage,
    features: [DeviceFeature.CoverPositionable, DeviceFeature.CoverStoppable],
  }),
  fx('cover shutter partial', DeviceType.Cover, ['cover'], cover('open', 60), {
    role: DeviceRole.CoverShutter,
    features: [DeviceFeature.CoverPositionable, DeviceFeature.CoverStoppable],
  }),
  fx('cover window opening', DeviceType.Cover, ['cover'], cover('opening', 30), {
    role: DeviceRole.CoverWindow,
  }),
  fx('alarm disarmed', DeviceType.AlarmPanel, ['alarm-panel'], alarm('disarmed')),
  fx(
    'alarm armed away, code required',
    DeviceType.AlarmPanel,
    ['alarm-panel'],
    alarm('armed_away', { codeRequired: true }),
  ),
  fx('script ready', DeviceType.Script, ['script-runner'], {
    'script-runner': { isRunning: false, lastRunAt: 1, lastRunSuccess: true },
  }),
  fx('button', DeviceType.Button, ['button'], {}),
  fx('lock offline', DeviceType.Lock, ['lock-control'], lock('locked'), {
    online: false,
  }),
]

export function buildFixture(f: TileFixture): Draft<HeroModel> {
  return buildHeroModel({
    device: {
      id: 7,
      type: f.type,
      role: f.role,
      name: 'Dev',
      online: f.online ?? true,
    },
    caps: f.caps,
    features: f.features,
    slices: f.slices,
    now: NOW,
    remoteCommands: null,
    access: { canActuate: f.canActuate ?? true },
  })
}
