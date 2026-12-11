/** The provider section of the Customize table (planning#815 P1b): when it shows and what it lists. */
import { describe, expect, it } from 'vitest'
import { foldProviderLines, providerTableLines } from '../ProviderRows'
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

describe('foldProviderLines', () => {
  const lines = providerTableLines({ ready: true, rows: [ROW], error: null })
  it('folds the rows behind one toggle that counts them', () => {
    expect(foldProviderLines(lines, false)).toEqual([
      { kind: 'providerSection' },
      { kind: 'advanced', cap: 'providers', count: 1 },
    ])
  })
  it('lists the rows after the toggle once opened', () => {
    expect(foldProviderLines(lines, true).map((l) => l.kind)).toEqual([
      'providerSection',
      'advanced',
      'providerEntry',
    ])
  })
  it('never folds a pending read, a failure or an empty section', () => {
    const pending = providerTableLines({ ready: false, rows: [], error: null })
    expect(foldProviderLines(pending, false)).toEqual(pending)
    expect(foldProviderLines([], false)).toEqual([])
    const failed = providerTableLines({ ready: false, rows: [], error: 'boom' })
    expect(foldProviderLines(failed, false).map((l) => l.kind)).toEqual([
      'providerSection',
      'providerError',
    ])
  })
})
