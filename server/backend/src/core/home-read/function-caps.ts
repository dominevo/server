/**
 * Which capabilities of a device each function reads, from the lists the reads themselves use: for the
 * page of what the Chat covers (`scripts/lib/chat-coverage.ts`).
 */
import { HomeKindSchema } from '@dominevo/types'
import { ENERGY_CAP } from './home-energy.js'
import { CARE_CAPS } from './home-read.provider.js'
import { canBeActive, stateCapsOf } from './home-state.js'
import { WEATHER_CAPS } from './home-weather.js'

/** Whether a device is reachable is said of every device that is asked for its state. */
const REACHABLE = 'device-status'
const KINDS = HomeKindSchema.options

export const READ_CAPS_OF_FUNCTION: ReadonlyMap<string, readonly string[]> = new Map([
  ['home_devices', [REACHABLE, ...new Set(KINDS.flatMap(stateCapsOf))]],
  ['home_active', [REACHABLE, ...new Set(KINDS.filter(canBeActive).flatMap(stateCapsOf))]],
  ['home_batteries', CARE_CAPS],
  ['home_events', ['pipeline-analytics']],
  ['home_camera', ['snapshot']],
  ['home_weather', WEATHER_CAPS],
  ['home_energy', [ENERGY_CAP]],
])
