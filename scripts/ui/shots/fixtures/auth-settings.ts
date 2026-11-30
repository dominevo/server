import { authSettingsHandlers } from './_auth-settings'
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'auth-settings',
  description: 'System -> Settings with the Authentication section incl. allowed browser origins',
  handlers: {
    ...authSettingsHandlers(true),
    // The Settings page also draws the daylight card and the per-user group.
    'daylightPhase.getPhase': {
      phase: { phase: 'day', since: 1_700_000_000_000, source: 'sun' },
      configured: { source: 'sun' },
      fallbackReason: null,
      checkedAt: 1_700_000_600_000,
    },
    'preferences.get': { rows: [] },
  },
})
