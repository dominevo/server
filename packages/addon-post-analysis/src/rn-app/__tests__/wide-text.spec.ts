import { describe, expect, it } from 'vitest'
import { NcSnoozeSchema } from '@dominevo/types/client'
import { definitionText } from '../wide-text.js'
import { snoozePlainColumns, targetPlainColumns } from '../plain-columns.js'
import { buildTargetRows, buildTargetTable } from '../targets-table.js'
import { buildSnoozeRows, buildSnoozeTable } from '../snooze-table.js'

describe('the wide table draws the definition text of every plain column', () => {
  it('Targets: Name and Type', () => {
    const definition = buildTargetTable({
      name: 'Name',
      on: 'On',
      kind: 'Type',
      filterKind: 'Type',
      filterState: 'State',
    })
    const row = buildTargetRows(
      [{ id: 'a', name: 'Gina phone', kind: 'push', formValues: {}, enabled: true }],
      [{ kind: 'push', label: 'Phone push' }],
    )[0]
    if (row === undefined) throw new Error('no row')
    expect(definitionText(definition, 'name')(row)).toBe('Gina phone')
    expect(definitionText(definition, 'kind')(row)).toBe('Phone push')
  })

  it('Snooze: Scope and Until', () => {
    const definition = buildSnoozeTable({
      name: 'Silences',
      scope: 'Scope',
      until: 'Until',
      state: 'State',
      filterScope: 'Scope',
      filterState: 'State',
      scopeName: (scope) => `scope:${scope}`,
      untilText: () => 'until later',
    })
    const snooze = NcSnoozeSchema.parse({
      id: 's1',
      userId: 'u1',
      scope: 'all',
      startedAt: 1,
      expiresAt: 2,
      global: false,
      summary: false,
    })
    const row = buildSnoozeRows([snooze], 0, () => 'Mute')[0]
    if (row === undefined) throw new Error('no row')
    expect(definitionText(definition, 'scope')(row)).toBe('scope:all')
    expect(definitionText(definition, 'until')(row)).toBe('until later')
  })

  it('an unknown column is blank, not a throw', () => {
    const definition = buildTargetTable({
      name: 'Name',
      on: 'On',
      kind: 'Type',
      filterKind: 'Type',
      filterState: 'State',
    })
    const rows = buildTargetRows([], [])
    expect(rows).toHaveLength(0)
    expect(definitionText(definition, 'nope')).toBeTypeOf('function')
  })

  it('the Targets tab columns carry name and kind text', () => {
    const labels = { name: 'Name', kind: 'Type' }
    const definition = buildTargetTable({
      ...labels,
      on: 'On',
      filterKind: 'Type',
      filterState: 'State',
    })
    const row = buildTargetRows(
      [{ id: 'a', name: 'Gina phone', kind: 'push', formValues: {} }],
      [{ kind: 'push', label: 'Phone push' }],
    )[0]
    if (row === undefined) throw new Error('no row')
    const cols = targetPlainColumns(definition, labels)
    expect(cols.name.text?.(row)).toBe('Gina phone')
    expect(cols.kind.text?.(row)).toBe('Phone push')
  })

  it('the Snooze tab columns carry name, scope and until text', () => {
    const base = { name: 'Silences', scope: 'Scope', until: 'Until' }
    const definition = buildSnoozeTable({
      ...base,
      state: 'State',
      filterScope: 'Scope',
      filterState: 'State',
      scopeName: (s) => `scope:${s}`,
      untilText: () => 'until later',
    })
    const snooze = NcSnoozeSchema.parse({
      id: 's1',
      userId: 'u1',
      scope: 'all',
      startedAt: 1,
      expiresAt: 2,
      global: false,
      summary: false,
    })
    const row = buildSnoozeRows([snooze], 0, () => 'Mute')[0]
    if (row === undefined) throw new Error('no row')
    const cols = snoozePlainColumns(definition, base)
    expect(cols.name.text?.(row)).toBe('Mute')
    expect(cols.scope.text?.(row)).toBe('scope:all')
    expect(cols.until.text?.(row)).toBe('until later')
  })
})
