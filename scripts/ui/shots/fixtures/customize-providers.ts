/**
 * Customize tab of a camera whose capabilities have a provider CHOICE (planning#815):
 * PTZ served by the camera (an auto-track wrapper could take over), snapshot
 * served by a wrapper, a native-only cap and an unbound one. `/devices/101?tab=customize`
 * (the same fixture serves `?tab=bindings` for the before shot).
 * Load alone (`--fixtures customize-providers`).
 */
import cameraArea from './customize-camera-events'
import { defineFixtures } from './_define'

const NATIVE = 'provider-reolink'

const entry = (capName: string, providerAddonId: string, providerNodeId = 'hub') => ({
  capName,
  providerAddonId,
  providerNodeId,
  nativeAddonId: NATIVE,
})

export default defineFixtures({
  area: 'customize-providers',
  description: 'Customize tab of a camera with provider rows: native, wrapped and unbound caps',
  handlers: {
    ...cameraArea.handlers,
    'deviceManager.getBindings': (i: { deviceId: number }) => ({
      deviceId: i.deviceId,
      entries: [
        entry('device-ops', NATIVE),
        entry('ptz', NATIVE),
        entry('snapshot', 'stream-broker', 'node-garage'),
        entry('recording', 'recorder'),
        entry('detection-pipeline', 'pipeline-orchestrator'),
      ],
    }),
    'deviceManager.listBindableCapsForDeviceType': [
      { capName: 'device-ops', wrappers: [] },
      { capName: 'ptz', wrappers: ['ptz-autotrack'] },
      { capName: 'snapshot', wrappers: ['stream-broker', 'snapshot'] },
      { capName: 'recording', wrappers: [] },
      { capName: 'audio-analysis', wrappers: ['audio-analyzer'] },
    ],
  },
})
