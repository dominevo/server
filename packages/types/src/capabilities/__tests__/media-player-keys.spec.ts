import { describe, expect, it } from 'vitest'
import { DeviceFeature } from '../../device/device-type.js'
import { mediaPlayerFeaturesOfRoles } from '../../remote/remote-media-features.js'
import { isRemoteKnownRole } from '../../remote/remote-roles.js'
import {
  MediaPlayerKeyResultSchema,
  MediaPlayerStatusSchema,
  mediaPlayerCapability,
} from '../media-player.cap.js'

const baseStatus = {
  state: 'off',
  volumeLevel: null,
  isMuted: null,
  source: '',
  availableSources: [],
  currentMedia: null,
  position: null,
  duration: null,
  shuffle: null,
  repeat: null,
  lastChangedAt: 1,
}

describe('media player keys are remote roles', () => {
  it('a status without keys parses with an empty list', () => {
    expect(MediaPlayerStatusSchema.parse(baseStatus).keys).toEqual([])
  })

  it('status keys, sendKey and listKeys speak remote roles, colours and custom buttons included', () => {
    const status = MediaPlayerStatusSchema.parse({
      ...baseStatus,
      keys: ['up', 'color_red', 'custom:netflix'],
    })
    expect(status.keys).toEqual(['up', 'color_red', 'custom:netflix'])
    expect(MediaPlayerStatusSchema.safeParse({ ...baseStatus, keys: ['arrow_up'] }).success).toBe(
      false,
    )
    const input = mediaPlayerCapability.methods.sendKey.input
    expect(input.parse({ deviceId: 1, key: 'custom:netflix' }).repeat).toBe(1)
    expect(input.safeParse({ deviceId: 1, key: 'nope' }).success).toBe(false)
    expect(input.safeParse({ deviceId: 1, key: 'ok', repeat: 51 }).success).toBe(false)
  })

  it('the four colour keys are known roles', () => {
    for (const role of ['color_red', 'color_green', 'color_yellow', 'color_blue']) {
      expect(isRemoteKnownRole(role)).toBe(true)
    }
  })

  it('a button with a dedicated method is no key', () => {
    expect(mediaPlayerFeaturesOfRoles(['volume_up', 'power'], 0)).not.toContain(
      DeviceFeature.MediaPlayerKeys,
    )
  })

  it('any other bound button gives MediaPlayerKeys, a widget alone does not', () => {
    expect(mediaPlayerFeaturesOfRoles(['up', 'ok'], 0)).toContain(DeviceFeature.MediaPlayerKeys)
    expect(mediaPlayerFeaturesOfRoles(['custom:netflix'], 0)).toEqual([
      DeviceFeature.MediaPlayerKeys,
    ])
    expect(mediaPlayerFeaturesOfRoles(['source_select'], 0)).toEqual([])
    expect(mediaPlayerFeaturesOfRoles([], 0)).toEqual([])
  })

  it('the result union parses both branches', () => {
    expect(MediaPlayerKeyResultSchema.parse({ status: 'sent', sends: 2 })).toEqual({
      status: 'sent',
      sends: 2,
    })
    expect(
      MediaPlayerKeyResultSchema.parse({ status: 'refused', reason: 'unsupported-key' }),
    ).toEqual({ status: 'refused', reason: 'unsupported-key' })
    expect(
      MediaPlayerKeyResultSchema.safeParse({ status: 'refused', reason: 'nope' }).success,
    ).toBe(false)
  })
})
