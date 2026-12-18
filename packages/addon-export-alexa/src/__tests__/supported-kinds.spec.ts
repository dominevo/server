/**
 * The picker lists every kind the export can publish (planning#1136): a kind with an
 * adapter but missing from `SUPPORTED_KINDS` could never be chosen. A fan and a media
 * player are published with their interfaces.
 */
import { DeviceFeature } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { GENERIC_DEVICE_TYPES, buildGenericDeviceEndpoint } from '../endpoints/generic-device.js'
import { SUPPORTED_KINDS } from '../supported-kinds.js'

function interfacesOf(
  type: string,
  capNames: readonly string[],
  features: readonly string[],
  slices: Record<string, unknown>,
) {
  const endpoint = buildGenericDeviceEndpoint({
    deviceId: 1,
    stableId: 's1',
    name: 'Device',
    type,
    capNames,
    features,
    slices,
  })
  if (endpoint === null) throw new Error(`${type} was not published`)
  return endpoint.capabilities.map((c) => c.interface)
}

describe('SUPPORTED_KINDS', () => {
  it('lists every device type the generic export can publish', () => {
    for (const type of GENERIC_DEVICE_TYPES) expect(SUPPORTED_KINDS).toContain(type)
  })

  it('lists fan and media-player', () => {
    expect(SUPPORTED_KINDS).toContain('fan')
    expect(SUPPORTED_KINDS).toContain('media-player')
  })

  it('publishes a fan with its interfaces', () => {
    const ifaces = interfacesOf('fan', ['fan-control', 'switch'], [], {
      'fan-control': {
        speed: 40,
        percentageStep: 10,
        preset: '',
        availablePresets: [],
        direction: null,
        oscillating: false,
        lastChangedAt: 1,
      },
    })
    expect(ifaces).toContain('Alexa.PowerController')
    expect(ifaces).toContain('Alexa.RangeController')
  })

  it('publishes a media player with its interfaces', () => {
    const ifaces = interfacesOf(
      'media-player',
      ['media-player'],
      [DeviceFeature.MediaPlayerPower],
      {
        'media-player': {
          state: 'standby',
          stateSource: 'assumed',
          assumedFields: [],
          volumeLevel: null,
          isMuted: null,
          source: '',
          availableSources: [],
          sources: [],
          currentMedia: null,
          position: null,
          duration: null,
          shuffle: null,
          repeat: null,
          lastChangedAt: 1,
        },
      },
    )
    expect(ifaces).toContain('Alexa.PowerController')
  })
})
