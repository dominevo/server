/**
 * Customize tab of the dryer (505) with its "Source device" link row: the edit button opens the
 * one-device picker dialog (`SourceSelectorDevicesDialog`, single). Load alone
 * (`--fixtures customize-source-picker`), then `--step 'click:[data-testid$="-edit"]'`.
 */
import { defineFixtures } from './_define'
import meterGroup from './customize-meter-group'

const HA = 'provider-homeassistant'
const ZB = 'provider-zigbee'

const more = (
  id: number,
  name: string,
  type: string,
  location: string,
  addonId: string,
  role: string | null = null,
) => ({
  id,
  stableId: `fx-${String(id)}`,
  addonId,
  type,
  name,
  location,
  disabled: false,
  parentDeviceId: null,
  role,
  online: true,
  probed: true,
  features: [],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: {},
})

/** A fleet that spans types, roles, areas and integrations, so the picker's filter row has work to do. */
const EXTRA = [
  more(601, 'Porch floodlight', 'light', 'Porch', HA, 'floodlight'),
  more(602, 'Hall lamp', 'light', 'Hall', HA),
  more(603, 'Hall motion', 'sensor', 'Hall', ZB, 'pir-sensor'),
  more(604, 'Cellar siren', 'siren', 'Cellar', ZB, 'siren'),
  more(605, 'Kitchen plug', 'switch', 'Kitchen', ZB),
  more(606, 'Garage plug', 'switch', 'Garage', HA),
  more(607, 'Garage door sensor', 'sensor', 'Garage', ZB),
]

const meterListAll = meterGroup.handlers['deviceManager.listAll']
const known: readonly unknown[] = Array.isArray(meterListAll) ? meterListAll : []

export default defineFixtures({
  area: 'customize-source-picker',
  description: 'Dryer Customize tab with the cap-link row, for the one-device picker dialog',
  handlers: {
    ...meterGroup.handlers,
    'deviceManager.listAll': [...known, ...EXTRA],
    'deviceManager.listDeviceIdsByCaps': () => [560, ...EXTRA.map((d) => d.id)],
    'integrations.list': [
      {
        id: 'int_ha',
        addonId: HA,
        name: 'Home Assistant',
        enabled: true,
        processState: 'running',
        info: {},
      },
      {
        id: 'int_zb',
        addonId: ZB,
        name: 'Zigbee',
        enabled: true,
        processState: 'running',
        info: {},
      },
    ],
    'coreBlocks.list': [],
    'coreBlocks.listCompositions': [],
    'coreBlocks.listTemplateInstances': [],
    'deviceManager.listAreas': [],
    'deviceHistory.listSeries': [],
    'mediaPlayerCommands.describe': { roles: [], power: 'none', sources: [] },
    'tags.list': [],
    'userManagement.listUsers': [],
  },
})
