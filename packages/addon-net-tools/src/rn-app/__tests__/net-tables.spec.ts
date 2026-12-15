import { describe, expect, it } from 'vitest'
import { sortTableRows } from '@dominevo/ui-library/headless'
import { buildFileRows, buildHostRows } from '../net-model.js'
import {
  buildFileTable,
  buildHostTable,
  fileSortOf,
  orderedFileRows,
  definitionText,
  LIST_GROUP_KEY,
} from '../net-tables.js'
import { hostFixture, knownFixture } from './net-fixtures.js'

const hostLabels = {
  label: 'Name',
  address: 'Address',
  system: 'System',
  reach: 'Reached from',
  offers: 'Offers',
  key: 'Key',
  filterSystem: 'System',
  filterKey: 'Confirmed',
  systemName: (s: string) => s.toUpperCase(),
  keyName: (r: { keyState: string }) => (r.keyState === 'pinned' ? 'yes' : 'no'),
}

describe('the hosts table', () => {
  const rows = buildHostRows(
    [
      hostFixture({ id: 'a', label: 'Zed' }),
      hostFixture({ id: 'b', label: 'alpha', system: 'nas' }),
    ],
    [knownFixture({ hostId: 'a' })],
    undefined,
  )
  const table = buildHostTable(hostLabels)
  it('a plain column shows what the definition says, not an empty cell', () => {
    const text = definitionText(table, 'system')
    expect(rows.map(text)).toEqual(['LINUX', 'NAS'])
    expect(definitionText(table, 'offers')(rows[0]!)).toBe('ssh · sftp')
    expect(definitionText(table, 'missing')(rows[0]!)).toBeNull()
  })
  it('sorts the key column confirmed first', () => {
    const key = table.columns.find((c) => c.id === 'key')
    expect(key?.value?.(rows[0]!)).toBeLessThan(Number(key?.value?.(rows[1]!)))
  })
  it('filters on the system and on a confirmed key', () => {
    const bySystem = table.filters?.find((f) => f.id === 'system')
    expect(bySystem?.kind).toBe('enum')
    const confirmed = table.filters?.find((f) => f.id === 'key')
    expect(confirmed?.kind === 'boolean' && rows.map((r) => confirmed.test(r))).toEqual([
      true,
      false,
    ])
  })
})

describe('the files table', () => {
  const rows = buildFileRows([
    { name: 'b', kind: 'file', size: 1, modifiedAt: 5, permissions: null },
    { name: 'a', kind: 'folder', size: null, modifiedAt: 9, permissions: null },
    { name: 'c', kind: 'file', size: 9, modifiedAt: 1, permissions: null },
  ])
  const table = buildFileTable({
    name: 'n',
    size: 's',
    modified: 'm',
    sizeText: () => null,
    whenText: () => null,
  })

  it('the headless table alone puts folders LAST on a descending name (why the order is applied after it)', () => {
    const desc = sortTableRows(table, rows, { columnKey: 'name', dir: 'desc' })
    expect(desc.map((r) => r.name)).toEqual(['c', 'b', 'a'])
  })

  it('keeps folders before files for every column and direction', () => {
    for (const columnKey of ['name', 'size', 'modified']) {
      for (const dir of ['asc', 'desc'] as const) {
        const sorted = sortTableRows(table, rows, { columnKey, dir })
        const shown = orderedFileRows(sorted, { columnKey, dir })
        expect(shown[0]?.isFolder).toBe(true)
        expect(shown.slice(1).every((r) => !r.isFolder)).toBe(true)
      }
    }
    expect(orderedFileRows(rows, { columnKey: 'size', dir: 'desc' }).map((r) => r.name)).toEqual([
      'a',
      'c',
      'b',
    ])
  })

  it('reads an unknown column as the default sort', () => {
    expect(fileSortOf({ columnKey: 'nope', dir: 'desc' })).toEqual({ key: 'name', dir: 'asc' })
    expect(fileSortOf(null)).toEqual({ key: 'name', dir: 'asc' })
  })
})

describe('the list group', () => {
  // The kit's DataList buckets rows by first-seen group key and keeps their order inside a bucket.
  const bucketed = <Row>(rows: readonly Row[], key: (row: Row) => string): readonly Row[] => {
    const order: string[] = []
    const byKey = new Map<string, Row[]>()
    for (const row of rows) {
      const k = key(row)
      const list = byKey.get(k)
      if (list === undefined) {
        order.push(k)
        byKey.set(k, [row])
      } else list.push(row)
    }
    return order.flatMap((k) => byKey.get(k) ?? [])
  }
  const sorted = buildHostRows(
    [
      hostFixture({ id: 'a', label: 'Alpha', group: 'Lab' }),
      hostFixture({ id: 'b', label: 'Bravo', group: 'Office' }),
      hostFixture({ id: 'c', label: 'Charlie', group: 'Lab' }),
    ],
    [],
    undefined,
  )

  it('one group key keeps the sorted sequence exactly as it is', () => {
    expect(bucketed(sorted, () => LIST_GROUP_KEY).map((r) => r.label)).toEqual([
      'Alpha',
      'Bravo',
      'Charlie',
    ])
  })

  it('grouping by the host group would have moved Charlie up', () => {
    expect(bucketed(sorted, (r) => r.group).map((r) => r.label)).toEqual([
      'Alpha',
      'Charlie',
      'Bravo',
    ])
  })
})
