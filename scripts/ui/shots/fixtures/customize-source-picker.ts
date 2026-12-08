/**
 * Customize tab of the dryer (505) with its "Source device" link row: the edit button opens the
 * one-device picker dialog (`SourceSelectorDevicesDialog`, single). Load alone
 * (`--fixtures customize-source-picker`), then `--step 'click:[data-testid$="-edit"]'`.
 */
import { defineFixtures } from './_define'
import meterGroup from './customize-meter-group'

export default defineFixtures({
  area: 'customize-source-picker',
  description: 'Dryer Customize tab with the cap-link row, for the one-device picker dialog',
  handlers: {
    ...meterGroup.handlers,
    'coreBlocks.list': [],
    'coreBlocks.listCompositions': [],
    'coreBlocks.listTemplateInstances': [],
    'deviceManager.listAreas': [],
    'deviceHistory.listSeries': [],
    'remote.listCommands': { commands: [], layoutTemplateId: null },
    'tags.list': [],
    'userManagement.listUsers': [],
  },
})
