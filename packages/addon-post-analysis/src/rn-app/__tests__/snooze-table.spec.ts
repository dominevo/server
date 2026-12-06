import { describe, expect, it } from 'vitest'
import { deriveTableModel, initialTableState } from '@dominevo/ui-library/headless'
import { NcSnoozeSchema } from '@dominevo/types/client'
import type { NcSnooze } from '../nc-model.js'
import {
  buildSnoozeRows,
  buildSnoozeTable,
  RECENT_SNOOZE_COUNT,
  SNOOZE_FILTER_SCOPE,
  SNOOZE_FILTER_STATE,
  type SnoozeTableLabels,
} from '../snooze-table.js'

const NOW = 1_000_000_000

function snooze(id: string, over: Record<string, unknown> = {}): NcSnooze {
  return NcSnoozeSchema.parse({
    id,
    userId: 'u1',
    scope: 'all',
    startedAt: NOW - 600_000,
    expiresAt: NOW + 600_000,
    global: false,
    summary: false,
    ...over,
  })
}

const labels: SnoozeTableLabels = {
  name: 'Silences',
  scope: 'Scope',
  until: 'Until',
  state: 'State',
  filterScope: 'Scope',
  filterState: 'State',
  scopeName: (scope) => scope,
  untilText: (row) => (row.active ? 'live' : 'ended'),
}
const definition = buildSnoozeTable(labels)
const nameOf = (s: NcSnooze): string => `name-${s.id}`

describe('the rows of the Snooze table', () => {
  it('lists every live window and only the most recent closed ones', () => {
    const closed = Array.from({ length: 8 }, (_, i) =>
      snooze(`old${i}`, {
        startedAt: NOW - 10_000_000 + i,
        expiresAt: NOW - 5_000_000 + i,
      }),
    )
    const rows = buildSnoozeRows([snooze('live1'), snooze('live2'), ...closed], NOW, nameOf)
    expect(rows.filter((r) => r.active)).toHaveLength(2)
    expect(rows.filter((r) => !r.active)).toHaveLength(RECENT_SNOOZE_COUNT)
    // the newest-opened closed windows survive
    expect(rows.filter((r) => !r.active).map((r) => r.id)).toContain('old7')
    expect(rows.filter((r) => !r.active).map((r) => r.id)).not.toContain('old0')
  })

  it('carries what it silences (resolved by the caller) and its audience and classes', () => {
    const rows = buildSnoozeRows(
      [
        snooze('a', {
          scope: 'rule',
          ruleId: 'r1',
          global: true,
          classes: ['person'],
        }),
      ],
      NOW,
      nameOf,
    )
    expect(rows[0]).toMatchObject({
      name: 'name-a',
      scope: 'rule',
      global: true,
      classes: ['person'],
    })
  })
})

describe('the Snooze table', () => {
  const rows = buildSnoozeRows(
    [
      snooze('closed', {
        startedAt: NOW - 9_000_000,
        expiresAt: NOW - 8_000_000,
      }),
      snooze('liveOld', {
        startedAt: NOW - 500_000,
        scope: 'rule',
        ruleId: 'r',
      }),
      snooze('liveNew', {
        startedAt: NOW - 100_000,
        scope: 'device',
        deviceId: 3,
      }),
    ],
    NOW,
    nameOf,
  )

  it('opens live first, the most recently opened first, closed last', () => {
    const model = deriveTableModel(definition, rows, initialTableState(definition))
    expect(model.rows.map((r) => r.id)).toEqual(['liveNew', 'liveOld', 'closed'])
  })

  it('filters by scope and by live / ended', () => {
    const base = initialTableState(definition)
    const byScope = deriveTableModel(definition, rows, {
      ...base,
      filters: { [SNOOZE_FILTER_SCOPE]: ['device'] },
    })
    expect(byScope.rows.map((r) => r.id)).toEqual(['liveNew'])
    const ended = deriveTableModel(definition, rows, {
      ...base,
      filters: { [SNOOZE_FILTER_STATE]: ['false'] },
    })
    expect(ended.rows.map((r) => r.id)).toEqual(['closed'])
  })

  it('offers all three scopes even when no row has one', () => {
    const only = rows.filter((r) => r.scope === 'device')
    const model = deriveTableModel(definition, only, initialTableState(definition))
    expect(
      model.filters.find((f) => f.id === SNOOZE_FILTER_SCOPE)?.options.map((o) => o.value),
    ).toEqual(['all', 'rule', 'device'])
  })
})
