/**
 * System -> Settings, the "Day and night" card (planning#736/#737): a light
 * sensor is the configured source and the hub-wide authority has fallen back
 * to the sun because the sensor could not be read. Invented data.
 */
import { defineFixtures } from './_define'
import { D, NOW } from './_time'

const SENSOR = {
  source: 'sensor',
  deviceId: 11,
  cap: 'ambient-light-sensor',
  fieldPath: 'illuminance',
  darkBelow: 20,
  hysteresis: 10,
  minDwellMin: 15,
} as const

const DEVICE = {
  id: 11,
  name: 'Porch light sensor',
  type: 'sensor',
  location: 'Garden',
  integrationId: 'mqtt',
  integrationLabel: 'MQTT',
  online: true,
  disabled: false,
  compatible: true,
  values: [
    { cap: 'ambient-light-sensor', path: 'illuminance', label: 'Illuminance', reading: '42 lx' },
  ],
}

/** Five invented days of readings: dark, bright from a morning time, dark again in the evening. */
function history() {
  const day = (back: number, riseMin: number, setMin: number) => {
    const start = Math.floor(NOW / D) * D - back * D
    const at = (minute: number, mean: number) => ({
      t: start + minute * 60_000,
      samples: 1,
      mean,
      twMean: null,
      min: mean,
      max: mean,
      last: mean,
      delta: null,
      state: null,
      states: null,
    })
    return [at(0, 2), at(riseMin, 120), at(720, 800), at(setMin, 4), at(1380, 0)]
  }
  return [
    ...day(5, 455, 1030),
    ...day(4, 462, 1025),
    ...day(3, 470, 1040),
    ...day(2, 480, 1020),
    ...day(1, 475, 1035),
  ]
}

export default defineFixtures({
  area: 'daylight',
  description: 'daylight-phase: sensor configured, the sun answering because the read failed',
  handlers: {
    'daylightPhase.getPhase': {
      phase: { phase: 'night', since: 1_700_000_000_000, source: 'sun' },
      configured: SENSOR,
      fallbackReason: 'Porch light sensor did not answer.',
      checkedAt: 1_700_000_600_000,
    },
    'daylightPhase.getSettings': SENSOR,
    'mut:daylightPhase.setSettings': null,
    'deviceHistory.query': {
      resolution: '5m',
      truncated: false,
      series: [{ scope: '', before: null, derivedFrom: null, points: history() }],
    },
    'deviceManager.search': (input: { ids?: number[] }) => ({
      items: [DEVICE],
      nextCursor: null,
      total: 1,
      compatibleTotal: 1,
      fleetTotal: 12,
      hiddenIncompatible: 0,
      facets: { locations: [], integrations: [], types: [] },
      suggested: [],
      missingIds: (input.ids ?? []).filter((id) => id !== 11),
    }),
  },
})
