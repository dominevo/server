import type { DaylightSettings, IDeviceRemovalHookProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { withDaylightUse } from '../daylight/daylight-device-use.js'

const SENSOR: DaylightSettings = {
  source: 'sensor',
  deviceId: 9,
  cap: 'ambient-light-sensor',
  fieldPath: 'illuminance',
  darkBelow: 20,
  hysteresis: 30,
  minDwellMin: 10,
}
const base: IDeviceRemovalHookProvider = {
  onDeviceRemoved: async () => ({ counts: {} }),
  listDeviceData: async () => [],
  describeDeviceUse: async () => ({ read: 'ok', error: null, references: [] }),
}
const use = (settings: () => Promise<DaylightSettings>, deviceId: number) =>
  withDaylightUse(base, { getSettings: settings }).describeDeviceUse?.({ deviceId })

describe('the day and night setting as a use of a device', () => {
  it('names the sensor it reads, and says that the setting stays', async () => {
    expect(await use(async () => SENSOR, 9)).toMatchObject({
      read: 'ok',
      references: [{ kind: 'daylight-setting', owner: 'core-blocks', effect: 'kept' }],
    })
  })

  it('names no other device, and none at all while the sun is the source', async () => {
    expect((await use(async () => SENSOR, 8))?.references).toEqual([])
    expect((await use(async () => ({ source: 'sun' }), 9))?.references).toEqual([])
  })

  it('is a failed answer when the setting cannot be read, never an empty one', async () => {
    const failed = await use(async () => {
      throw new Error('records unreadable')
    }, 9)
    expect(failed).toEqual({ read: 'failed', error: 'records unreadable', references: [] })
  })
})
