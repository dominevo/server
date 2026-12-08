/**
 * Customize tab of a dryer with nothing customized yet: the "+ Add customization" menu offers the
 * whole "Power and energy" meter from one device, and the empty collection sections carry an Add
 * button. Load alone (`--fixtures customize-add-menu`), route `/devices/505?tab=customize`.
 */
import { defineFixtures } from './_define'
import meterArea from './customize-meter-group'

export default defineFixtures({
  area: 'customize-add-menu',
  description:
    'Customize tab, nothing linked: whole-meter menu entry and empty-section Add buttons',
  handlers: {
    ...meterArea.handlers,
    'coreBlocks.getCustomization': { state: 'loaded', view: null },
    'coreBlocks.getCapLinks': { status: 'ok', links: [] },
    'integrations.getAvailableTypes': [],
    'coreBlocks.list': { blocks: [] },
    'coreBlocks.listCompositions': { state: 'loaded', views: [] },
    'coreBlocks.listTemplateInstances': { instances: [] },
    'deviceManager.listAreas': [],
    'userManagement.listUsers': [],
    'deviceHistory.listSeries': [],
    'deviceExtension.listSlots': [],
  },
})
