import { describe, expect, it } from 'vitest'

import {
  JPEG_LIVE_MAX_FPS,
  JPEG_LIVE_WIDTH_LADDER,
  JpegLiveGrantRequestSchema,
  cameraStreamsCapability,
} from '../index.js'

describe('JpegLiveGrantRequestSchema', () => {
  it('defaults to the low slot, 320 px, 2 fps and no live intent', () => {
    expect(JpegLiveGrantRequestSchema.parse({ deviceId: 5 })).toEqual({
      deviceId: 5,
      slot: 'low',
      width: 320,
      fps: 2,
    })
  })

  it('refuses a width or rate outside the ladder bounds', () => {
    expect(JpegLiveGrantRequestSchema.safeParse({ deviceId: 5, width: 1920 }).success).toBe(false)
    expect(JpegLiveGrantRequestSchema.safeParse({ deviceId: 5, width: 100 }).success).toBe(false)
    expect(
      JpegLiveGrantRequestSchema.safeParse({ deviceId: 5, fps: JPEG_LIVE_MAX_FPS + 1 }).success,
    ).toBe(false)
    expect(JpegLiveGrantRequestSchema.safeParse({ deviceId: 5, fps: 0 }).success).toBe(false)
  })

  it('refuses device id 0', () => {
    expect(JpegLiveGrantRequestSchema.safeParse({ deviceId: 0 }).success).toBe(false)
  })

  it('shares the snapshot link plane ladder', () => {
    expect(JPEG_LIVE_WIDTH_LADDER).toEqual([160, 240, 320, 480, 640, 960])
  })

  it('is a device-role method on the device-scope camera-streams cap', () => {
    expect(cameraStreamsCapability.scope).toBe('device')
    expect(cameraStreamsCapability.methods.getJpegLiveGrant.role).toBe('device')
  })
})
