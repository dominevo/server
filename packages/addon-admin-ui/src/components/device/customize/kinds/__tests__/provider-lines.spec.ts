/** The provider section of the Customize table (planning#815 P1b): when it shows and what it lists. */
import { describe, expect, it } from 'vitest'
import { providerTableLines } from '../ProviderRows'
import { NO_WRAPPER, type ProviderRow } from '../provider-model'

const ROW: ProviderRow = {
  capName: 'ptz',
  activeId: NO_WRAPPER,
  nativeAddonId: 'n',
  providerAddonId: 'n',
  providerNodeId: 'hub',
  choices: [{ id: NO_WRAPPER }, { id: 'w' }],
}

describe('providerTableLines', () => {
  it('shows a pending line, never an empty section, while the query is unanswered', () => {
    expect(providerTableLines({ ready: false, rows: [], error: null }).map((l) => l.kind)).toEqual([
      'providerSection',
      'providerPending',
    ])
  })
  it('lists nothing once answered with no choice anywhere', () => {
    expect(providerTableLines({ ready: true, rows: [], error: null })).toEqual([])
  })
  it('lists a section and one entry per row', () => {
    expect(
      providerTableLines({ ready: true, rows: [ROW], error: null }).map((l) => l.kind),
    ).toEqual(['providerSection', 'providerEntry'])
  })
  it('names a failed read instead of hiding the section', () => {
    expect(
      providerTableLines({ ready: false, rows: [], error: 'boom' }).map((l) => l.kind),
    ).toEqual(['providerSection', 'providerError'])
  })
})
