import { describe, expect, it } from 'vitest'
import { MEDIA_SOCKET_DEFAULTS } from '../limits.js'
import {
  MEDIA_SOCKET_CONFIG_DEFAULTS,
  mediaSocketFields,
  mediaSocketSettingsOf,
} from '../settings.js'

describe('the settings of the media socket plane', () => {
  it('are four limits, and every one has a field: there is no switch', () => {
    expect(mediaSocketSettingsOf(MEDIA_SOCKET_CONFIG_DEFAULTS)).toEqual(MEDIA_SOCKET_DEFAULTS)
    const fields = mediaSocketFields().flatMap((field) => ('key' in field ? [field.key] : []))
    expect(fields.toSorted()).toEqual([
      'liveWsConnectionsPerHub',
      'liveWsConnectionsPerPerson',
      'liveWsStreamsPerCamera',
      'liveWsStreamsPerConnection',
    ])
  })

  it('a switch stored by an earlier version is ignored', () => {
    const stored = { ...MEDIA_SOCKET_CONFIG_DEFAULTS, liveWsEnabled: false }
    expect(mediaSocketSettingsOf(stored)).toEqual(MEDIA_SOCKET_DEFAULTS)
  })

  it.each([0, -1, 2.5, Number.NaN, 100_000])('a limit of %d counts as not set', (value) => {
    const config = { ...MEDIA_SOCKET_CONFIG_DEFAULTS, liveWsConnectionsPerHub: value }
    expect(mediaSocketSettingsOf(config).connectionsPerHub).toBe(64)
  })

  it('let one connection show a whole wall of cameras', () => {
    expect(MEDIA_SOCKET_DEFAULTS.streamsPerConnection).toBe(16)
  })

  it('a limit in its range holds', () => {
    const config = { ...MEDIA_SOCKET_CONFIG_DEFAULTS, liveWsStreamsPerCamera: 5 }
    expect(mediaSocketSettingsOf(config).streamsPerCamera).toBe(5)
  })
})
