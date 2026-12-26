/** The timelapse asks the camera's switches whether detection is off (planning#1627). */
import { expect, it } from 'vitest'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import type { AnalyticsApi, AnalyticsStores } from '../boot-types.js'
import { BuildNotificationPorts } from '../build-timelapse-ports.js'

it('reads the switches of the camera asked about, and passes a failed read on', async () => {
  const asked: number[] = []
  const api: AnalyticsApi = Object.assign(Object.create(null), {
    pipelineOrchestrator: {
      getCameraStatus: {
        query: async ({ deviceId }: { readonly deviceId: number }) => {
          asked.push(deviceId)
          if (deviceId === 9) throw new Error('no answer')
          return { switchedOff: deviceId === 7 ? ['object-detection'] : [], degraded: [] }
        },
      },
    },
  })
  const stores: AnalyticsStores = Object.create(null)
  const ports = new BuildNotificationPorts(
    Object.assign(Object.create(null), {
      ctx: () => ({ logger: makeSilentLogger() }),
      pinnedFfmpeg: () => async () => 'ffmpeg',
    }),
  ).buildTimelapsePorts(api, stores)
  await expect(ports.isDetectionOff({ deviceId: 7 })).resolves.toBe(true)
  await expect(ports.isDetectionOff({ deviceId: 8 })).resolves.toBe(false)
  await expect(ports.isDetectionOff({ deviceId: 9 })).rejects.toThrow('no answer')
  expect(asked).toEqual([7, 8, 9])
})
