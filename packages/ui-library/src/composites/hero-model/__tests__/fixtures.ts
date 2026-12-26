import { frameworkCatalogLookup } from '@dominevo/types/node'
import {
  buildHeroModel,
  DeviceFeature,
  resolveHeroModel,
  resolveHeroMeasurement,
  type Draft,
  type HeroMeasurement,
  type HeroModel,
} from '@dominevo/types'

import type { HeroLabels } from '../hero-labels'

const NOW = 1_700_000_000_000

/** English words the host would supply; specs pin what the card draws from them. */
export const TEST_LABELS: HeroLabels = {
  noValue: '–',
  callFailed: 'The device did not accept the command',
  historyTooltip: 'Opens the history of this device.',
  consumables: {
    label: 'Consumables',
    low: (count) => `${String(count)} low`,
    ok: 'OK',
    tooltip: 'Shows the level of each consumable and which ones need attention.',
  },
  power: {
    label: 'Power source',
    on: 'On',
    off: 'Off',
    tooltip: 'Opens a menu to cut or restore the power feeding this device, or to restart it.',
    tooltipReadOnly:
      'Whether the power source feeding this device is on. Your session cannot change it.',
  },
}

export function buildModel(
  type: string,
  caps: readonly string[],
  slices: Record<string, unknown>,
  canActuate = true,
  features: readonly string[] = [],
  role: string | null = null,
): HeroModel {
  return resolveHeroModel(
    buildHeroModel({
      device: { id: 7, type, role, name: 'Device', online: true },
      caps,
      features,
      slices,
      now: NOW,
      remoteCommands: null,
      access: { canActuate },
    }),
    (locale) => frameworkCatalogLookup(locale),
  )
}

/** The wire reading of a measurement draft, texts read from the shipped catalogs. */
export function wireMeasurement(draft: Draft<HeroMeasurement>): HeroMeasurement {
  return resolveHeroMeasurement(draft, (locale) => frameworkCatalogLookup(locale))
}

export const WASHER_SLICES: Record<string, unknown> = {
  'running-state': {
    running: true,
    since: NOW - 60_000,
    source: 'native',
    phase: 'Rinse',
    lastFetchedAt: NOW,
  },
  'power-meter': { power: 412, energy: 18.4, lastFetchedAt: NOW },
}

export const PLUG_SLICES: Record<string, unknown> = {
  switch: { on: true, lastChangedAt: NOW },
  'power-meter': { power: 38, energy: 2.1, lastFetchedAt: NOW },
}

/** A climate device that names its modes; `mode` and `action` are the test's. */
export const CLIMATE_SLICE: Record<string, unknown> = {
  mode: 'off',
  action: 'off',
  availableModes: ['off', 'heat', 'cool', 'auto', 'dry', 'fan_only'],
  fanMode: '',
  availableFanModes: [],
  preset: '',
  availablePresets: [],
  target: 21,
  targetHigh: null,
  targetLow: null,
  targetHumidity: null,
  currentTemp: 20.9,
  currentHumidity: null,
  swingVertical: null,
  swingHorizontal: null,
  lastFetchedAt: 1,
}

export const MEDIA_SLICE: Record<string, unknown> = {
  state: 'playing',
  stateSource: 'reported',
  assumedFields: [],
  keys: [],
  volumeLevel: 40,
  isMuted: false,
  source: 'HDMI 1',
  availableSources: ['HDMI 1', 'HDMI 2'],
  currentMedia: { type: 'music', title: 'Song', artist: 'Band' },
  position: null,
  duration: null,
  shuffle: null,
  repeat: null,
  positionUpdatedAt: null,
  contentId: null,
  idleReason: null,
  lastChangedAt: 0,
}

export const MEDIA_FEATURES: readonly string[] = [
  DeviceFeature.MediaPlayerVolume,
  DeviceFeature.MediaPlayerMute,
]
