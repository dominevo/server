import { describe, expect, it } from 'vitest'
import type { SiteModesSettings } from '@dominevo/types'
import { draftOfSettings, draftProblem, pendingChanges, settingsOfDraft } from '../site-modes-draft'

const SCHEDULED: SiteModesSettings = {
  season: {
    source: 'schedule',
    summerStarts: '04-15',
    winterStarts: '10-20',
    override: { value: 'winter', since: 1_700_000_000_000 },
  },
  holiday: {
    source: 'schedule',
    ranges: [{ from: '2026-08-01', to: '2026-08-20' }],
  },
}
const MANUAL: SiteModesSettings = {
  season: { source: 'manual', value: 'summer' },
  holiday: { source: 'manual', value: false },
}

describe('site modes draft', () => {
  it('round-trips a scheduled configuration, override included', () => {
    expect(settingsOfDraft(draftOfSettings(SCHEDULED), SCHEDULED)).toEqual(SCHEDULED)
    expect(pendingChanges(SCHEDULED, draftOfSettings(SCHEDULED))).toBe(0)
  })

  it('round-trips a manual configuration', () => {
    expect(settingsOfDraft(draftOfSettings(MANUAL), MANUAL)).toEqual(MANUAL)
  })

  it('editing the dates keeps the override; switching to manual drops it', () => {
    const edited = { ...draftOfSettings(SCHEDULED), summerStarts: '05-01' }
    const saved = settingsOfDraft(edited, SCHEDULED)
    expect(saved.season).toMatchObject({
      summerStarts: '05-01',
      override: { value: 'winter' },
    })
    expect(pendingChanges(SCHEDULED, edited)).toBe(1)
    const manual = settingsOfDraft(
      {
        ...draftOfSettings(SCHEDULED),
        seasonSource: 'manual',
        seasonManual: 'winter',
      },
      SCHEDULED,
    )
    expect(manual.season).toEqual({ source: 'manual', value: 'winter' })
  })

  it('names the schema refusal: equal season dates, a backwards range', () => {
    const same = { ...draftOfSettings(SCHEDULED), winterStarts: '04-15' }
    expect(draftProblem(same, SCHEDULED)).toMatch(/same day/)
    const backwards = {
      ...draftOfSettings(SCHEDULED),
      ranges: [{ from: '2026-08-20', to: '2026-08-01' }],
    }
    expect(draftProblem(backwards, SCHEDULED)).toMatch(/ends on or after/)
    expect(draftProblem(draftOfSettings(SCHEDULED), SCHEDULED)).toBeUndefined()
  })
})
