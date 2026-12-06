import { describe, expect, it } from 'vitest'
import type { TableDefinition } from '../table-definition'
import {
  deriveTableModel,
  filterTableRows,
  initialTableState,
  sortTableRows,
  toggleTableFilterValue,
  toggleTableSort,
} from '../table-model'

interface Row {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly tags: readonly string[]
  readonly online: boolean
  readonly cpu: number | null
}

const rows: readonly Row[] = [
  {
    id: 'a',
    name: 'Front-Door',
    kind: 'cam',
    tags: ['x'],
    online: true,
    cpu: 30,
  },
  {
    id: 'b',
    name: 'back yard',
    kind: 'cam',
    tags: ['x', 'y'],
    online: false,
    cpu: null,
  },
  { id: 'c', name: 'Hub', kind: 'hub', tags: [], online: true, cpu: 9 },
  { id: 'd', name: 'Garage', kind: 'cam', tags: ['y'], online: true, cpu: 100 },
]

const definition: TableDefinition<Row> = {
  columns: [
    {
      id: 'name',
      label: 'Name',
      mobile: 'primary',
      value: (r) => r.name,
      sortable: true,
    },
    {
      id: 'cpu',
      label: 'CPU',
      mobile: 'keep',
      value: (r) => r.cpu,
      sortable: true,
    },
    {
      id: 'byId',
      mobile: 'hidden',
      label: 'Id desc-ish',
      value: (r) => r.id,
      sortable: true,
      compare: (a, b) => b.id.localeCompare(a.id),
    },
    { id: 'kind', label: 'Kind', mobile: 'detail', value: (r) => r.kind },
  ],
  searchFields: [{ id: 'name', text: (r) => r.name }],
  filters: [
    { kind: 'enum', id: 'kind', label: 'Kind', values: (r) => [r.kind] },
    {
      kind: 'enum',
      id: 'tag',
      label: 'Tag',
      values: (r) => r.tags,
      options: ['x', 'y', 'z'],
    },
    { kind: 'boolean', id: 'online', label: 'Online', test: (r) => r.online },
  ],
}

const ids = (list: readonly Row[]): string => list.map((r) => r.id).join('')

describe('filterTableRows', () => {
  it('search is separator- and case-insensitive', () => {
    const state = initialTableState(definition, { search: 'frontdoor' })
    expect(ids(filterTableRows(definition, rows, state))).toBe('a')
    expect(ids(filterTableRows(definition, rows, { ...state, search: 'BACK-yard' }))).toBe('b')
  })

  it('ORs inside a filter and ANDs across filters', () => {
    const state = initialTableState(definition, {
      filters: { tag: ['x', 'y'], online: ['true'] },
    })
    expect(ids(filterTableRows(definition, rows, state))).toBe('ad')
  })

  it('boolean filter selects false rows', () => {
    const state = initialTableState(definition, {
      filters: { online: ['false'] },
    })
    expect(ids(filterTableRows(definition, rows, state))).toBe('b')
  })

  it('ignores a selected value no row carries', () => {
    const state = initialTableState(definition, { filters: { tag: ['z'] } })
    expect(ids(filterTableRows(definition, rows, state))).toBe('abcd')
  })
})

describe('sortTableRows', () => {
  it('sorts null last in both directions and never mutates', () => {
    const input = [...rows]
    expect(ids(sortTableRows(definition, input, { columnKey: 'cpu', dir: 'asc' }))).toBe('cadb')
    expect(ids(sortTableRows(definition, input, { columnKey: 'cpu', dir: 'desc' }))).toBe('dacb')
    expect(ids(input)).toBe('abcd')
  })

  it('a custom compare overrides the value order and honours direction', () => {
    expect(ids(sortTableRows(definition, rows, { columnKey: 'byId', dir: 'asc' }))).toBe('dcba')
    expect(ids(sortTableRows(definition, rows, { columnKey: 'byId', dir: 'desc' }))).toBe('abcd')
  })

  it('an unsortable column keeps the incoming order', () => {
    expect(ids(sortTableRows(definition, rows, { columnKey: 'kind', dir: 'desc' }))).toBe('abcd')
  })
})

describe('toggleTableSort', () => {
  it('walks asc, desc, none and ignores unsortable columns', () => {
    const asc = toggleTableSort(definition, null, 'name')
    expect(asc).toEqual({ columnKey: 'name', dir: 'asc' })
    const desc = toggleTableSort(definition, asc, 'name')
    expect(desc).toEqual({ columnKey: 'name', dir: 'desc' })
    expect(toggleTableSort(definition, desc, 'name')).toBeNull()
    expect(toggleTableSort(definition, asc, 'kind')).toBe(asc)
  })
})

describe('deriveTableModel', () => {
  it('derives options with counts over all rows, given options included at 0', () => {
    const model = deriveTableModel(definition, rows, initialTableState(definition))
    const kind = model.filters.find((f) => f.id === 'kind')
    expect(kind?.options.map((o) => [o.value, o.count])).toEqual([
      ['cam', 3],
      ['hub', 1],
    ])
    const tag = model.filters.find((f) => f.id === 'tag')
    expect(tag?.options.map((o) => [o.value, o.count])).toEqual([
      ['x', 2],
      ['y', 2],
      ['z', 0],
    ])
  })

  it('reports counts, selection and filtersActive', () => {
    const state = toggleTableFilterValue(initialTableState(definition), 'kind', 'hub')
    const model = deriveTableModel(definition, rows, state)
    expect(model.totalCount).toBe(4)
    expect(model.filteredCount).toBe(1)
    expect(model.filtersActive).toBe(true)
    expect(model.filters[0]?.options.find((o) => o.value === 'hub')?.selected).toBe(true)
  })

  it('pages after sorting and clamps a page past the end', () => {
    const state = initialTableState(definition, {
      sort: { columnKey: 'name', dir: 'asc' },
      page: 9,
    })
    const model = deriveTableModel(definition, rows, state, 3)
    expect(model.page).toEqual({
      page: 1,
      pageCount: 2,
      pageSize: 3,
      from: 4,
      to: 4,
    })
    expect(ids(model.rows)).toBe('c')
  })

  it('applies defaultSort and has no page model without a page size', () => {
    const withDefault: TableDefinition<Row> = {
      ...definition,
      defaultSort: { columnKey: 'name', dir: 'asc' },
    }
    const model = deriveTableModel(withDefault, rows, initialTableState(withDefault))
    expect(ids(model.rows)).toBe('badc')
    expect(model.page).toBeNull()
  })

  it('toggleTableFilterValue is immutable', () => {
    const before = initialTableState(definition, { page: 3 })
    const after = toggleTableFilterValue(before, 'kind', 'cam')
    expect(before.filters).toEqual({})
    expect(after.filters).toEqual({ kind: ['cam'] })
    expect(after.page).toBe(0)
  })

  describe('stable order', () => {
    interface Item {
      readonly key: string
      readonly name: string
      readonly group: string
      readonly on: boolean
    }
    const stable: TableDefinition<Item> = {
      columns: [
        {
          id: 'name',
          label: 'Name',
          mobile: 'primary',
          value: (r) => r.name,
          sortable: true,
        },
        {
          id: 'group',
          label: 'Group',
          mobile: 'keep',
          value: (r) => r.group,
          sortable: true,
        },
        {
          id: 'on',
          label: 'On',
          mobile: 'keep',
          value: (r) => String(r.on),
          sortable: true,
        },
      ],
      rowKey: (r) => r.key,
    }
    const items: readonly Item[] = [
      { key: '4', name: 'Delta', group: 'g', on: true },
      { key: '2', name: 'Bravo', group: 'g', on: true },
      { key: '3', name: 'Charlie', group: 'g', on: false },
      { key: '1', name: 'Alpha', group: 'g', on: true },
      { key: '5', name: 'Alpha', group: 'g', on: true },
    ]
    const order = (list: readonly Item[], col: string, dir: 'asc' | 'desc'): string =>
      sortTableRows(stable, list, { columnKey: col, dir })
        .map((r) => r.key)
        .join('')

    it('ties on the sort column fall back to name then key, whatever the incoming order', () => {
      expect(order(items, 'group', 'asc')).toBe('15234')
      expect(order(items.toReversed(), 'group', 'asc')).toBe('15234')
      expect(order(items.toReversed(), 'group', 'desc')).toBe('15234')
    })

    it('toggling a boolean field leaves the row indices of a name-sorted table unchanged', () => {
      const before = order(items, 'name', 'asc')
      const toggled = items.map((r) => (r.key === '2' ? { ...r, on: !r.on } : r))
      expect(order(toggled, 'name', 'asc')).toBe(before)
      // sorted by the boolean itself the row moves, but its ties stay in name order
      expect(order(toggled, 'on', 'asc')).toBe('23154')
    })
  })
})
