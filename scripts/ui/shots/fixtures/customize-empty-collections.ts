/**
 * Customize tab of the Porch light (303) with NOTHING linked: the empty collection sections
 * (linked cameras, linked devices, triggers) each carry an Add button. `/devices/303?tab=customize`.
 * Load alone (`--fixtures customize-empty-collections`).
 */
import linkedArea from './customize-linked-cameras'
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'customize-empty-collections',
  description: 'Customize tab with empty collection sections that can take an entry',
  handlers: {
    ...linkedArea.handlers,
    'deviceManager.getLinkedDevicesBatch': (i: { deviceIds: readonly number[] }) =>
      i.deviceIds.map((deviceId) => ({ deviceId, mode: 'manual', devices: [] })),
    'deviceExtension.listSlots': [],
    'integrations.getAvailableTypes': [],
    'coreBlocks.list': { blocks: [] },
    'coreBlocks.listTemplateInstances': { instances: [] },
    'userManagement.listUsers': [],
    'deviceHistory.listSeries': [],
    'deviceManager.listAreas': [],
  },
})
