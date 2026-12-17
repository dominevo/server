import { describe, expect, it } from 'vitest'
import { DeviceFeature } from '../../device/device-type.js'
import { mediaPlayerFeaturesOfRoles } from '../remote-media-features.js'

describe('mediaPlayerFeaturesOfRoles', () => {
  it('a widget role contributes no dedicated feature', () => {
    expect(mediaPlayerFeaturesOfRoles(['source_select'], 0)).not.toContain(
      DeviceFeature.MediaPlayerSelectSource,
    )
  })

  it('a dedicated role is also a key: the feature agrees with listKeys', () => {
    expect(mediaPlayerFeaturesOfRoles(['volume_up'], 0)).toEqual([
      DeviceFeature.MediaPlayerVolumeStep,
      DeviceFeature.MediaPlayerKeys,
    ])
  })

  it('derives the surface from what is bound, never from what a TV could do', () => {
    expect(
      mediaPlayerFeaturesOfRoles(['power', 'volume_up', 'volume_down', 'channel_up'], 0),
    ).toEqual([
      DeviceFeature.MediaPlayerPower,
      DeviceFeature.MediaPlayerVolumeStep,
      DeviceFeature.MediaPlayerChannelStep,
      DeviceFeature.MediaPlayerKeys,
    ])
  })

  it('offers a source surface only for declared sources, never for a bound button', () => {
    expect(mediaPlayerFeaturesOfRoles(['custom:netflix', 'input'], 0)).toEqual([
      DeviceFeature.MediaPlayerKeys,
    ])
    expect(mediaPlayerFeaturesOfRoles(['custom:netflix'], 1)).toEqual([
      DeviceFeature.MediaPlayerKeys,
      DeviceFeature.MediaPlayerSelectSource,
    ])
    expect(mediaPlayerFeaturesOfRoles([], 0)).toEqual([])
  })
})
