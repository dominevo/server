/**
 * Library → Vehicles (`/library?tab=vehicles`) and Library → Exports: the pages that carry the
 * date range filter and the New export dialog, with empty galleries. Invented data only.
 */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'date-selector',
  description: 'Library vehicles (date range filter) and exports (New export dialog), empty lists.',
  handlers: {
    'plateGallery.listPlates': [],
    'plateGallery.listVehicles': [],
  },
})
