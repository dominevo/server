/**
 * The Devices page Add flow with a long candidate list (123 found devices), to show the candidate
 * table fitting its dialog with the pager in view. Invented data.
 */
import { defineFixtures } from './_define'
import many from './add-device-many'
import modal from './devices-add-flow-modal'

export default defineFixtures({
  area: 'devices-add-flow-many',
  description: 'Devices Add flow through the Add device modal with a long candidate list',
  handlers: {
    ...modal.handlers,
    'deviceManager.adoptionListCandidates': many.handlers['deviceManager.adoptionListCandidates'],
    'deviceManager.adoptionListCandidateFilters':
      many.handlers['deviceManager.adoptionListCandidateFilters'],
  },
})
