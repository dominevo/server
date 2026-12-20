/**
 * The action and notifier rows of the device export table (D968). They are
 * built ONLY for the kinds the exporter answered: an unanswered kinds list is
 * unknown, which means devices only, never "supports nothing".
 */
import { describe, expect, it } from 'vitest'

import {
  buildEntityRows,
  ENTITY_FILTER_IDS,
  entityFilterOptionIds,
  supportedEntityKinds,
  unreadableEntityKinds,
} from '../export-entity-rows'

const PICKABLE = {
  entries: [
    {
      kind: 'action',
      actionId: 'internal:a',
      name: 'Open gate',
      source: 'internal',
      stepCount: 1,
    },
    {
      kind: 'action',
      actionId: 'internal:b',
      name: 'Arm night mode',
      source: 'internal',
      stepCount: 1,
    },
    {
      kind: 'notifier',
      targetId: 'tg:1',
      name: 'Phone',
      targetKind: 'ntfy',
      addonId: 'n',
      enabled: true,
    },
  ],
  unreadable: [],
}
const EXPOSED = [
  {
    entity: { kind: 'action', actionId: 'internal:a' },
    exposedAs: 'Open gate',
  },
]

describe('supportedEntityKinds', () => {
  it('keeps the non-device kinds the exporter answered', () => {
    expect(supportedEntityKinds(['device', 'action'])).toEqual(new Set(['action']))
    expect(supportedEntityKinds(['device', 'action', 'notifier'])).toEqual(
      new Set(['action', 'notifier']),
    )
    expect(supportedEntityKinds(['device'])).toEqual(new Set())
  })

  it('is null (unknown) when the exporter did not answer', () => {
    expect(supportedEntityKinds(undefined)).toBeNull()
    expect(supportedEntityKinds(null)).toBeNull()
    expect(supportedEntityKinds('nope')).toBeNull()
  })
})

describe('buildEntityRows', () => {
  it('lists actions with their exposed state, only when actions are supported', () => {
    const rows = buildEntityRows({
      kinds: new Set(['action']),
      pickable: PICKABLE,
      exposed: EXPOSED,
    })
    expect(rows.map((r) => [r.kind, r.name, r.exposed])).toEqual([
      ['action', 'Open gate', true],
      ['action', 'Arm night mode', false],
    ])
    expect(rows[0]?.ref).toEqual({ kind: 'action', actionId: 'internal:a' })
  })

  it('lists notification targets only when notifiers are supported', () => {
    const rows = buildEntityRows({
      kinds: new Set(['notifier']),
      pickable: PICKABLE,
      exposed: [],
    })
    expect(rows.map((r) => [r.kind, r.name])).toEqual([['notifier', 'Phone']])
    expect(rows[0]?.ref).toEqual({ kind: 'notifier', targetId: 'tg:1' })
  })

  it('builds no row at all while the kinds are unanswered', () => {
    expect(buildEntityRows({ kinds: null, pickable: PICKABLE, exposed: EXPOSED })).toEqual([])
  })

  it('gives every row a key that cannot collide with a device id', () => {
    const rows = buildEntityRows({
      kinds: new Set(['action', 'notifier']),
      pickable: PICKABLE,
      exposed: [],
    })
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
    for (const row of rows) expect(Number.isNaN(Number(row.key))).toBe(true)
  })

  it('an unanswered list yields no rows rather than throwing', () => {
    expect(
      buildEntityRows({
        kinds: new Set(['action', 'notifier']),
        pickable: undefined,
        exposed: undefined,
      }),
    ).toEqual([])
  })
})

describe('entityFilterOptionIds', () => {
  it('offers a filter only for a supported kind', () => {
    expect(entityFilterOptionIds(new Set(['action']))).toEqual([ENTITY_FILTER_IDS.action])
    expect(entityFilterOptionIds(new Set(['action', 'notifier']))).toEqual([
      ENTITY_FILTER_IDS.action,
      ENTITY_FILTER_IDS.notifier,
    ])
    expect(entityFilterOptionIds(null)).toEqual([])
  })
})

describe('unreadableEntityKinds', () => {
  const both = new Set<'action' | 'notifier'>(['action', 'notifier'])
  it('names the asked kinds the single read could not answer', () => {
    expect(
      unreadableEntityKinds({
        kinds: both,
        pickable: { entries: [], unreadable: ['notifier', 'device'] },
        failed: false,
      }),
    ).toEqual(new Set(['notifier']))
  })
  it('a failed query makes every asked kind unreadable', () => {
    expect(unreadableEntityKinds({ kinds: both, pickable: undefined, failed: true })).toEqual(both)
  })
  it('an unanswered, not failed read says nothing and an unasked kind is ignored', () => {
    expect(unreadableEntityKinds({ kinds: both, pickable: undefined, failed: false }).size).toBe(0)
    expect(
      unreadableEntityKinds({
        kinds: new Set(['action']),
        pickable: { entries: [], unreadable: ['notifier'] },
        failed: false,
      }).size,
    ).toBe(0)
  })
})

describe('a phone folded into its device entry', () => {
  const PHONE = {
    entries: [
      {
        kind: 'device',
        deviceId: 5,
        name: 'My phone',
        type: 'sensor',
        addonId: 'pd',
        appTargetId: 'dominevo-app-5',
      },
      { kind: 'device', deviceId: 6, name: 'Lamp', type: 'sensor', addonId: 'x' },
    ],
    unreadable: [],
  }
  it('is one notifier row named after the device, exposed by its target id', () => {
    const rows = buildEntityRows({
      kinds: new Set(['notifier']),
      pickable: PHONE,
      exposed: [{ entity: { kind: 'notifier', targetId: 'dominevo-app-5' } }],
    })
    expect(rows.map((r) => [r.name, r.exposed, r.ref])).toEqual([
      ['My phone', true, { kind: 'notifier', targetId: 'dominevo-app-5' }],
    ])
  })
  it('never appears twice and is absent when notifiers are not supported', () => {
    const both = { ...PHONE, entries: [...PHONE.entries, ...PHONE.entries] }
    expect(
      buildEntityRows({ kinds: new Set(['notifier']), pickable: both, exposed: [] }).length,
    ).toBe(2)
    expect(buildEntityRows({ kinds: new Set(['action']), pickable: PHONE, exposed: [] })).toEqual(
      [],
    )
  })
  it('an unread device source means the fold was skipped: the notifier list is unreadable', () => {
    expect(
      unreadableEntityKinds({
        kinds: new Set(['notifier']),
        pickable: { entries: [], unreadable: ['device'] },
        failed: false,
      }),
    ).toEqual(new Set(['notifier']))
  })
})
