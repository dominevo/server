/**
 * Customize tab of a media player (an Echo): `/devices/961?tab=customize` has the
 * whole-capability "Source device" link (a metered plug is available), the provider
 * rows (native media-player, a wrapper choice on device-status) and nothing stored.
 * The operator's declutter report (planning#1132) and the single-device pick
 * (planning#1133) are shot here. Load alone (`--fixtures customize-media-player`).
 */
import mediaArea from './media-player'
import remoteArea from './remote'
import washerArea from './customize-washer'
import { defineFixtures } from './_define'

const ADDON = 'provider-alexa'

const entry = (capName: string) => ({
  capName,
  kind: 'native' as const,
  providerAddonId: ADDON,
  providerNodeId: 'hub',
  nativeAddonId: ADDON,
})

export default defineFixtures({
  area: 'customize-media-player',
  description: 'Customize tab of a media player: cap link, provider rows, nothing stored',
  handlers: {
    ...washerArea.handlers,
    ...mediaArea.handlers,
    'deviceManager.getBindings': (i: { deviceId?: number }) => ({
      deviceId: i.deviceId ?? 0,
      entries: [entry('media-player'), entry('device-status')],
    }),
    'deviceManager.listBindableCapsForDeviceType': [
      { capName: 'media-player', wrappers: [] },
      { capName: 'device-status', wrappers: ['status-watchdog'] },
    ],
    'deviceManager.getBindingsBatch': (i: { deviceIds: readonly number[] }) =>
      i.deviceIds.map((deviceId) => ({
        deviceId,
        entries: [entry('media-player'), entry('device-status')],
      })),
    'remote.getConfig': remoteArea.handlers['remote.getConfig'],
    'mediaPlayerCommands.getCommands': remoteArea.handlers['mediaPlayerCommands.getCommands'],
    'mediaPlayerCommands.describe': remoteArea.handlers['mediaPlayerCommands.describe'],
    'remote.getAssumedStatus': remoteArea.handlers['remote.getAssumedStatus'],
    'tags.list': [],
    'template.list': [],
    'coreBlocks.getCustomization': { state: 'loaded', view: null },
    'coreBlocks.getCapLinks': { status: 'ok', links: [] },
  },
})
