import { describe, expect, it } from 'vitest'
import { deriveTableModel, initialTableState } from '@dominevo/ui-library/headless'
import type { NcTargetInstance } from '../nc-model.js'
import {
  buildTargetRows,
  buildTargetTable,
  TARGET_FILTER_KIND,
  TARGET_FILTER_STATE,
  testOutcomeText,
  type TargetTableLabels,
} from '../targets-table.js'

function instance(id: string, name: string, kind: string, enabled?: boolean): NcTargetInstance {
  return {
    id,
    name,
    kind,
    formValues: {},
    ...(enabled === undefined ? {} : { enabled }),
  }
}

const labels: TargetTableLabels = {
  name: 'Name',
  on: 'On',
  kind: 'Type',
  filterKind: 'Type',
  filterState: 'State',
}
const kinds = [
  { kind: 'push', label: 'Phone push' },
  { kind: 'mail', label: 'Email' },
]
const instances = [
  instance('b', 'Gina phone', 'push', true),
  instance('a', 'Gina phone', 'push', false),
  instance('c', 'Work mail', 'mail'),
  instance('d', 'Old', 'legacy', false),
]
const definition = buildTargetTable(labels)
const rows = buildTargetRows(instances, kinds)
const idsOf = (model: { rows: readonly { id: string }[] }): string[] => model.rows.map((r) => r.id)

describe('target rows', () => {
  it('reads an absent enabled flag as on, and names the kind by its own label', () => {
    expect(rows.find((r) => r.id === 'c')?.enabled).toBe(true)
    expect(rows.find((r) => r.id === 'a')?.enabled).toBe(false)
    expect(rows.find((r) => r.id === 'b')?.kindLabel).toBe('Phone push')
    expect(rows.find((r) => r.id === 'd')?.kindLabel).toBe('legacy')
  })
})

describe('target switch', () => {
  it('offers a switch only to a target that has an enabled flag', () => {
    expect(rows.find((r) => r.id === 'a')?.switchable).toBe(true)
    expect(rows.find((r) => r.id === 'b')?.switchable).toBe(true)
    expect(rows.find((r) => r.id === 'c')?.switchable).toBe(false)
  })

  it('counts a target without the flag as always on in the State filter', () => {
    const base = initialTableState(definition)
    const on = deriveTableModel(definition, rows, {
      ...base,
      filters: { [TARGET_FILTER_STATE]: ['true'] },
    })
    const off = deriveTableModel(definition, rows, {
      ...base,
      filters: { [TARGET_FILTER_STATE]: ['false'] },
    })
    expect(idsOf(on)).toContain('c')
    expect(idsOf(off)).not.toContain('c')
  })
})

describe('target table', () => {
  it('sorts by name and breaks a name tie by id, so two rows with one name keep a fixed order', () => {
    const model = deriveTableModel(definition, rows, initialTableState(definition))
    expect(idsOf(model)).toEqual(['a', 'b', 'd', 'c'])
  })

  it('keeps every row where it was when a switch flips', () => {
    const state = initialTableState(definition)
    const before = idsOf(deriveTableModel(definition, rows, state))
    const flipped = rows.map((r) => ({ ...r, enabled: !r.enabled }))
    expect(idsOf(deriveTableModel(definition, flipped, state))).toEqual(before)
  })

  it('filters by type and by state, and offers the types the rows carry', () => {
    const base = initialTableState(definition)
    const byKind = deriveTableModel(definition, rows, {
      ...base,
      filters: { [TARGET_FILTER_KIND]: ['mail'] },
    })
    expect(idsOf(byKind)).toEqual(['c'])
    const off = deriveTableModel(definition, rows, {
      ...base,
      filters: { [TARGET_FILTER_STATE]: ['false'] },
    })
    expect(idsOf(off)).toEqual(['a', 'd'])
    const kindFilter = off.filters.find((f) => f.id === TARGET_FILTER_KIND)
    expect(kindFilter?.options.map((o) => o.value).sort()).toEqual(['legacy', 'mail', 'push'])
  })

  it('searches the name and the kind label', () => {
    const base = initialTableState(definition)
    expect(idsOf(deriveTableModel(definition, rows, { ...base, search: 'email' }))).toEqual(['c'])
    expect(idsOf(deriveTableModel(definition, rows, { ...base, search: 'work' }))).toEqual(['c'])
  })
})

describe('the test notice', () => {
  const texts = {
    ok: 'sent',
    unavailable: 'cannot',
    failed: { refused: 'refused', 'timed-out': 'late', 'not-delivered': 'failed' },
  }
  it('names what happened: the reason, or what the hub told an administrator', () => {
    expect(testOutcomeText({ kind: 'ok' }, texts)).toBe('sent')
    expect(testOutcomeText({ kind: 'untestable' }, texts)).toBe('cannot')
    expect(testOutcomeText({ kind: 'failed', reason: 'refused', error: 'bad' }, texts)).toBe('bad')
    expect(testOutcomeText({ kind: 'failed', reason: 'timed-out', error: null }, texts)).toBe(
      'late',
    )
  })
})
