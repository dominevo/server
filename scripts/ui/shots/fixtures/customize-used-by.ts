/**
 * Customize tab of a device other records read ("Used by"): the Porch light
 * (303) feeds the battery level of the Garage lamp's customization and is the
 * target of a remote's power button. `/devices/303?tab=customize`.
 * Load alone (`--fixtures customize-used-by`).
 */
import customizeArea from './customize'
import { defineFixtures } from './_define'

const base = customizeArea.handlers
const PORCH = { addonId: 'provider-homeassistant', stableId: 'dev-303' }
const LAMP = { addonId: 'provider-homeassistant', stableId: 'dev-304' }
const REMOTE_ID = 307

const LAMP_BLOCK = {
  id: 'blk-lamp',
  name: 'Garage lamp (customization)',
  code: '',
  enabled: true,
  createdAt: 1,
  updatedAt: 3,
  createdBy: 'admin',
  status: 'running',
  lastChangedAt: 1,
  source: {
    kind: 'composition',
    composition: {
      target: { kind: 'existing', device: LAMP },
      features: [
        {
          kind: 'fields',
          cap: 'battery',
          fields: { level: { kind: 'from', source: PORCH, cap: 'battery', fieldPath: 'level' } },
        },
      ],
    },
  },
}

export default defineFixtures({
  area: 'customize-used-by',
  description: 'Customize tab of a device a customization and a remote read',
  handlers: {
    ...base,
    'coreBlocks.listCompositions': {
      state: 'loaded',
      views: [{ block: LAMP_BLOCK, state: { kind: 'answered', state: { deviceId: 304 } } }],
    },
    'deviceManager.getLinkedDevicesBatch': (i: { deviceIds: readonly number[] }) =>
      i.deviceIds.map((deviceId) => ({ deviceId, mode: 'manual', devices: [] })),
    'auth.listLoginMethods': [],
    'deviceHistory.listSeries': [],
    'coreBlocks.listTemplateInstances': { instances: [] },
    'deviceManager.listDeviceIdsByCaps': (i: { capNames: readonly string[] }) => {
      if (i.capNames[0] === 'remote') return [REMOTE_ID]
      const answer = base['deviceManager.listDeviceIdsByCaps']
      return typeof answer === 'function' ? Reflect.apply(answer, undefined, [i]) : []
    },
    'remote.getConfig': {
      layoutTemplateId: null,
      defaultTransmitterId: 303,
      bindings: {
        power: { action: { kind: 'cap', deviceId: 303, cap: 'switch', method: 'setState' } },
      },
      customButtons: [],
      sources: [],
      stepDelayMs: 100,
    },
  },
})
