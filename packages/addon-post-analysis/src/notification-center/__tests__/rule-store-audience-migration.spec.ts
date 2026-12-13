/**
 * planning#1042 — a rule on a system bucket row moves to the audience that row stood for, once.
 *
 * Disarm: make `migratedId` return the id unchanged -> every case here fails; drop the write in
 * `migrateAudienceTargets` -> the "persisted" case fails; drop the de-duplication -> the "both
 * old and new" case keeps two entries.
 */
import type { NcRuleInput } from '@dominevo/types'
import {
  NcRuleInputSchema,
  SYSTEM_BUCKET_IDS,
  audienceTargetId,
  bucketTargetId,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { migrateAudienceTargets } from '../audience-migration.js'
import { ncRecordKinds } from '../record-kinds.js'
import { NcRuleStore } from '../rule-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const ADMIN_ROW = bucketTargetId(SYSTEM_BUCKET_IDS.admin)
const ALARM_ROW = bucketTargetId(SYSTEM_BUCKET_IDS.alarm)
const REGULAR_ROW = bucketTargetId(SYSTEM_BUCKET_IDS.regular)
const GROUP = bucketTargetId('fam')

function input(extra: Record<string, unknown> = {}): NcRuleInput {
  return NcRuleInputSchema.parse({
    name: 'Parcel',
    delivery: 'immediate',
    targets: [{ targetId: ADMIN_ROW }, { targetId: ALARM_ROW }, { targetId: GROUP }],
    conditions: { classes: ['person'] },
    ...extra,
  })
}

async function storeWith(rule: NcRuleInput) {
  const world = makeNcRecords()
  const open = () =>
    new NcRuleStore({
      kind: world.records.kind(ncRecordKinds.rules),
      logger: makeSilentLogger(),
      newId: () => 'rule-1',
    })
  const first = open()
  const created = await first.create(rule, 'admin')
  return {
    created,
    first,
    reload: async () => {
      const s = open()
      await s.load()
      return s
    },
  }
}

describe('migrateAudienceTargets', () => {
  it('moves the system rows to their audience, keeps a group, and returns the same rule when nothing is legacy', async () => {
    const { created } = await storeWith(input())
    const moved = migrateAudienceTargets(created)
    expect(moved.targets.map((t) => t.targetId)).toEqual([
      audienceTargetId('admins'),
      audienceTargetId('default'),
      GROUP,
    ])
    expect(migrateAudienceTargets(moved)).toBe(moved)
  })

  it('two old rows that share an audience become one target, and the disabled set and overrides follow', async () => {
    const { created: base } = await storeWith(
      input({
        targets: [{ targetId: ALARM_ROW }, { targetId: REGULAR_ROW }],
        targetOverrides: {
          [ALARM_ROW]: { priority: 5 },
          [audienceTargetId('default')]: { priority: 2 },
        },
      }),
    )
    const moved = migrateAudienceTargets({ ...base, disabledTargetIds: [ALARM_ROW, REGULAR_ROW] })
    expect(moved.targets.map((t) => t.targetId)).toEqual([audienceTargetId('default')])
    expect(moved.disabledTargetIds).toEqual([audienceTargetId('default')])
    // The override already on the audience wins.
    expect(moved.targetOverrides).toEqual({ [audienceTargetId('default')]: { priority: 2 } })
  })
})

describe('NcRuleStore.migrateAudienceTargets', () => {
  it('persists the move, marks nothing else, and a second run changes nothing', async () => {
    const { first, reload } = await storeWith(input())
    const before = first.get('rule-1')
    await first.migrateAudienceTargets()
    const after = first.get('rule-1')
    expect(after?.targets.map((t) => t.targetId)).toEqual([
      audienceTargetId('admins'),
      audienceTargetId('default'),
      GROUP,
    ])
    // The marker field proves the rest of the row is untouched.
    expect(after?.updatedAt).toBe(before?.updatedAt)
    expect(after?.name).toBe('Parcel')
    // Persisted: a fresh store reads the new ids with no migration of its own.
    const fresh = await reload()
    expect(fresh.get('rule-1')?.targets.map((t) => t.targetId)).toEqual([
      audienceTargetId('admins'),
      audienceTargetId('default'),
      GROUP,
    ])
    const settled = fresh.get('rule-1')
    await fresh.migrateAudienceTargets()
    expect(fresh.get('rule-1')).toBe(settled)
    expect(fresh.get('rule-1')?.targets).toHaveLength(3)
  })
})
