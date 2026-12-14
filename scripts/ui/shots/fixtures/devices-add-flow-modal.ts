/**
 * The Devices page Add flow carried through to the Add device modal: the two-instance Reolink
 * fixture with the scan and adoption answers of the integration page's Add device modal. The
 * Devices fixture wins where both answer. Invented data.
 */
import { defineFixtures } from './_define'
import addDevice from './add-device'
import addDeviceChildren from './add-device-children'
import flow from './devices-add-flow'

const adoption = (list: unknown): unknown =>
  Array.isArray(list)
    ? list.map((entry: Record<string, unknown>) =>
        entry['addonId'] === 'provider-reolink' ? { ...entry, kind: 'device-adoption' } : entry,
      )
    : list

export default defineFixtures({
  area: 'devices-add-flow-modal',
  description: 'Devices Add flow through the Add device modal (scan and children-only paths)',
  handlers: {
    ...addDevice.handlers,
    ...flow.handlers,
    'integrations.getAvailableTypes': adoption(flow.handlers['integrations.getAvailableTypes']),
    'deviceManager.discoveryProviders': {
      providers: [{ addonId: 'provider-reolink', label: 'Reolink' }],
    },
    'deviceManager.adoptionListCandidates':
      addDeviceChildren.handlers['deviceManager.adoptionListCandidates'],
  },
})
