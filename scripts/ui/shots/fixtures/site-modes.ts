/**
 * System -> Settings, the "Season and holiday" card (planning#1137): both modes follow a
 * schedule, the season is held by hand over it. Invented data.
 */
import { defineFixtures } from './_define'

const CONFIGURED = {
  season: {
    source: 'schedule',
    summerStarts: '04-15',
    winterStarts: '10-20',
    override: { value: 'winter', since: 1_700_000_000_000 },
  },
  holiday: {
    source: 'schedule',
    ranges: [
      { from: '2026-08-03', to: '2026-08-23' },
      { from: '2026-12-24', to: '2027-01-06' },
    ],
  },
} as const

export default defineFixtures({
  area: 'site-modes',
  description: 'site-modes: scheduled season held by hand, scheduled holiday ranges',
  handlers: {
    'siteModes.getModes': {
      modes: {
        season: 'winter',
        holiday: false,
        nextChangeAtMs: 1_701_000_000_000,
      },
      sources: { season: 'override', holiday: 'schedule' },
      configured: CONFIGURED,
      checkedAt: 1_700_000_600_000,
    },
    'siteModes.getSettings': CONFIGURED,
    'mut:siteModes.setSettings': null,
    'mut:siteModes.setOverride': null,
  },
})
