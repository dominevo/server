/**
 * The page of a climate device in one mode, doing one thing (planning#1639, D1275):
 * `/devices/521?climate=heat-idle` (mode, then action; `none` for a device that does not say).
 * Load it BEFORE `appliances`, which answers the rest of the page.
 */
import { defineFixtures } from './_define'
import { NOW } from './_time'

function asked(): { readonly mode: string; readonly action: string | null } {
  const [mode = 'heat', action = 'none'] = (
    new URLSearchParams(window.location.search).get('climate') ?? 'heat-idle'
  ).split('-')
  return { mode, action: action === 'none' ? null : action }
}

export default defineFixtures({
  area: 'climate-page',
  description: 'The device page of 521 by mode and action (?climate=heat-idle)',
  handlers: {
    'deviceState.getCapSlice': ({ capName }: { readonly capName: string }) =>
      capName === 'climate-control'
        ? {
            ...asked(),
            availableModes: ['off', 'heat', 'cool', 'auto', 'dry', 'fan_only'],
            fanMode: 'auto',
            availableFanModes: ['auto', 'low', 'high'],
            preset: '',
            availablePresets: [],
            target: 23,
            targetHigh: null,
            targetLow: null,
            targetHumidity: null,
            currentTemp: 20.5,
            currentHumidity: 48,
            swingVertical: null,
            swingHorizontal: null,
            minTemp: 5,
            maxTemp: 30,
            tempStep: 0.5,
            lastFetchedAt: NOW,
          }
        : capName === 'device-status'
          ? { online: true, lastChangedAt: NOW }
          : null,
  },
})
