/** The hero model of a climate device, by mode and by what it is doing. */
import type { DeviceRole } from '../../../../packages/types/src/device/device-type.ts'
import type { HeroModel } from '../../../../packages/types/src/device/hero/hero-model.ts'
import { wireHeroModel } from './_hero-wire.ts'
import { NOW } from './_time'

export interface ClimateHero {
  readonly id: number
  readonly name: string
  readonly role: DeviceRole | null
  readonly mode: string
  readonly action: string
}

export const climateHeroModel = ({ id, name, role, mode, action }: ClimateHero): HeroModel =>
  wireHeroModel({
    device: { id, type: 'climate', role, name, online: true },
    caps: ['device-status', 'climate-control'],
    features: [],
    slices: {
      'climate-control': {
        mode,
        action,
        availableModes: ['off', 'heat', 'cool', 'auto', 'dry', 'fan_only'],
        fanMode: 'auto',
        availableFanModes: ['auto', 'low', 'high'],
        preset: '',
        availablePresets: [],
        target: 21,
        targetHigh: null,
        targetLow: null,
        targetHumidity: null,
        currentTemp: 21.3,
        currentHumidity: 48,
        swingVertical: null,
        swingHorizontal: null,
        minTemp: 16,
        maxTemp: 30,
        tempStep: 1,
        lastFetchedAt: NOW,
      },
    },
    now: NOW,
    remoteCommands: null,
    access: { canActuate: true },
  })
