import type { ConfigField } from '@dominevo/types'
import { MEDIA_SOCKET_DEFAULTS, type MediaSocketSettings } from './limits.js'

/** The hub settings of the media socket plane, as they are stored. */
export interface MediaSocketConfig {
  readonly liveWsEnabled: boolean
  readonly liveWsStreamsPerConnection: number
  readonly liveWsConnectionsPerPerson: number
  readonly liveWsConnectionsPerHub: number
  readonly liveWsStreamsPerCamera: number
}

export const MEDIA_SOCKET_CONFIG_DEFAULTS: MediaSocketConfig = {
  liveWsEnabled: MEDIA_SOCKET_DEFAULTS.enabled,
  liveWsStreamsPerConnection: MEDIA_SOCKET_DEFAULTS.streamsPerConnection,
  liveWsConnectionsPerPerson: MEDIA_SOCKET_DEFAULTS.connectionsPerPerson,
  liveWsConnectionsPerHub: MEDIA_SOCKET_DEFAULTS.connectionsPerHub,
  liveWsStreamsPerCamera: MEDIA_SOCKET_DEFAULTS.streamsPerCamera,
}

const MAX: Readonly<Record<Exclude<keyof MediaSocketConfig, 'liveWsEnabled'>, number>> = {
  liveWsStreamsPerConnection: 16,
  liveWsConnectionsPerPerson: 64,
  liveWsConnectionsPerHub: 512,
  liveWsStreamsPerCamera: 256,
}

/** The limits in force. A stored value that is no whole number in its range counts as not set. */
export function mediaSocketSettingsOf(config: MediaSocketConfig): MediaSocketSettings {
  const limit = (key: keyof typeof MAX): number => {
    const value = config[key]
    const usable = Number.isInteger(value) && value >= 1 && value <= MAX[key]
    return usable ? value : MEDIA_SOCKET_CONFIG_DEFAULTS[key]
  }
  return {
    enabled: config.liveWsEnabled === true,
    streamsPerConnection: limit('liveWsStreamsPerConnection'),
    connectionsPerPerson: limit('liveWsConnectionsPerPerson'),
    connectionsPerHub: limit('liveWsConnectionsPerHub'),
    streamsPerCamera: limit('liveWsStreamsPerCamera'),
  }
}

export function mediaSocketFields(): ConfigField[] {
  return [
    {
      type: 'boolean',
      key: 'liveWsEnabled',
      label: 'Live video over a secure WebSocket',
      labelKey: 'pipeline:clusterSettings.s_live-ws.liveWsEnabled.label',
      description:
        'Offers live video on one encrypted connection per person, beside WebRTC: a secure WebSocket on an https address, a direct channel on an http address at home or on the mesh network. Off by default; switching it off ends the open connections.',
      descriptionKey: 'pipeline:clusterSettings.s_live-ws.liveWsEnabled.description',
      default: false,
    },
    {
      type: 'number',
      key: 'liveWsStreamsPerConnection',
      label: 'Streams per connection',
      labelKey: 'pipeline:clusterSettings.s_live-ws.liveWsStreamsPerConnection.label',
      description: 'How many cameras one connection may show at the same time.',
      descriptionKey: 'pipeline:clusterSettings.s_live-ws.liveWsStreamsPerConnection.description',
      min: 1,
      max: MAX.liveWsStreamsPerConnection,
      step: 1,
      default: MEDIA_SOCKET_DEFAULTS.streamsPerConnection,
    },
    {
      type: 'number',
      key: 'liveWsConnectionsPerPerson',
      label: 'Connections per person',
      labelKey: 'pipeline:clusterSettings.s_live-ws.liveWsConnectionsPerPerson.label',
      description: 'Over this a new connection is refused; the open ones stay.',
      descriptionKey: 'pipeline:clusterSettings.s_live-ws.liveWsConnectionsPerPerson.description',
      min: 1,
      max: MAX.liveWsConnectionsPerPerson,
      step: 1,
      default: MEDIA_SOCKET_DEFAULTS.connectionsPerPerson,
    },
    {
      type: 'number',
      key: 'liveWsConnectionsPerHub',
      label: 'Connections in total',
      labelKey: 'pipeline:clusterSettings.s_live-ws.liveWsConnectionsPerHub.label',
      description: 'All the connections of everybody together.',
      descriptionKey: 'pipeline:clusterSettings.s_live-ws.liveWsConnectionsPerHub.description',
      min: 1,
      max: MAX.liveWsConnectionsPerHub,
      step: 1,
      default: MEDIA_SOCKET_DEFAULTS.connectionsPerHub,
    },
    {
      type: 'number',
      key: 'liveWsStreamsPerCamera',
      label: 'Streams per camera',
      labelKey: 'pipeline:clusterSettings.s_live-ws.liveWsStreamsPerCamera.label',
      description: 'How often one camera may be shown at the same time, over all connections.',
      descriptionKey: 'pipeline:clusterSettings.s_live-ws.liveWsStreamsPerCamera.description',
      min: 1,
      max: MAX.liveWsStreamsPerCamera,
      step: 1,
      default: MEDIA_SOCKET_DEFAULTS.streamsPerCamera,
    },
  ]
}
