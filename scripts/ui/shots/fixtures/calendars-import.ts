/**
 * Integrations → Calendars (`/integrations?tab=services&section=calendars`): one imported calendar (the
 * `imported-calendar` kind of the `calendars` builtin) next to a connected one, so the table shows
 * the import entry point and a row's Re-import action. Invented data.
 */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'calendars-import',
  description: 'Integrations calendars section with an imported calendar',
  handlers: {
    'alerts.list': [],
    'alerts.getUnreadCount': 0,
    'calendars.listCalendars': [
      {
        id: 'calendars:imp_a1',
        name: 'Waste 2027',
        source: 'imported',
        enabled: true,
        visible: true,
        defaultColor: '#10B981',
        color: '#10B981',
      },
    ],
    'addons.listCapabilityProviders': (i: { capName: string }) =>
      i.capName === 'calendar-source' || i.capName === 'integration-instances'
        ? [{ addonId: 'calendars', capName: i.capName, isActive: true }]
        : [],
    'integrationInstances.describe': {
      role: 'services',
      instanceMode: 'multiple',
      kind: 'imported-calendar',
      canTest: false,
      kinds: [
        {
          id: 'imported-calendar',
          label: 'Imported calendar',
          functionCap: 'calendar-source',
          role: 'services',
        },
      ],
    },
    'integrationInstances.listInstances': [
      {
        id: 'imp_a1',
        name: 'Waste 2027',
        configured: true,
        enabled: true,
        kind: 'imported-calendar',
        formValues: {},
      },
    ],
    'mut:integrationInstances.createInstance': { id: 'imp_new' },
    'mut:calendars.importCalendarEvents': { imported: 3, rejected: 0 },
    'calendars.getPreferences': { calendars: {} },
    'calendars.listEvents': [],
  },
})
