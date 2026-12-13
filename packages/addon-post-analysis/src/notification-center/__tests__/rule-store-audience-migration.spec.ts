/**
 * planning#1042 — a rule on a system bucket row moves to the audience that row stood for, once,
 * and the move never silences a target that was delivering.
 *
 * Disarm: make `migratedId` return the id unchanged -> every case fails; resolve `allOff` to
 * "any disabled" -> the partial-disabled case fails; drop the write in the store -> the persisted
 * case fails; drop the legacy lookup in `isRuleTargetDisabled` -> the outbox-row case fails.
 */
import type { NcRuleInput } from '@dominevo/types'
import {
  NcRuleInputSchema,
  SYSTEM_BUCKET_IDS,
  audienceTargetId,
  bucketTargetId,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  makeLogRecorder,
  makeSilentLogger,
} from '../../pipeline-analytics/__tests__/test-helpers.js'
import { migrateAudienceTargets } from '../audience-migration.js'
import { ncRecordKinds } from '../record-kinds.js'
import { NcRuleStore } from '../rule-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const ADMIN_ROW = bucketTargetId(SYSTEM_BUCKET_IDS.admin)
const ALARM_ROW = bucketTargetId(SYSTEM_BUCKET_IDS.alarm)
const REGULAR_ROW = bucketTargetId(SYSTEM_BUCKET_IDS.regular)
const GROUP = bucketTargetId('fam')
const DEFAULT = audienceTargetId('default')
const ADMINS = audienceTargetId('admins')

function input(extra: Record<string, unknown> = {}): NcRuleInput {
  return NcRuleInputSchema.parse({
    name: 'Parcel',
    delivery: 'immediate',
    targets: [{ targetId: ADMIN_ROW }, { targetId: ALARM_ROW }, { targetId: GROUP }],
    conditions: { classes: ['person'] },
    ...extra,
  })
}

async function storeWith(rule: NcRuleInput, logger = makeSilentLogger()) {
  const world = makeNcRecords()
  const open = (log = logger) =>
    new NcRuleStore({
      kind: world.records.kind(ncRecordKinds.rules),
      logger: log,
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

const migrate = (rule: Parameters<typeof migrateAudienceTargets>[0]) => {
  const result = migrateAudienceTargets(rule)
  if (result === null) throw new Error('expected a migration')
  return result
}

describe('migrateAudienceTargets', () => {
  it('moves the system rows to their audience, keeps a group, and has nothing to do twice', async () => {
    const { created } = await storeWith(input())
    const done = migrate(created)
    expect(done.rule.targets.map((t) => t.targetId)).toEqual([ADMINS, DEFAULT, GROUP])
    expect(migrateAudienceTargets(done.rule)).toBeNull()
  })

  it('two old rows that share an audience become one target', async () => {
    const { created } = await storeWith(
      input({ targets: [{ targetId: ALARM_ROW }, { targetId: REGULAR_ROW }] }),
    )
    expect(migrate(created).rule.targets.map((t) => t.targetId)).toEqual([DEFAULT])
  })

  it('keeps the merged target enabled when only one of the rows it replaces was disabled', async () => {
    const { created } = await storeWith(
      input({ targets: [{ targetId: ALARM_ROW }, { targetId: REGULAR_ROW }] }),
    )
    const partial = migrate({ ...created, disabledTargetIds: [ALARM_ROW] }).rule
    expect(partial.disabledTargetIds).toEqual([])
    // The first row disabled, the second enabled: the order does not matter.
    const reversed = migrate({ ...created, disabledTargetIds: [REGULAR_ROW] }).rule
    expect(reversed.disabledTargetIds).toEqual([])
  })

  it('disables the merged target only when every row it replaces was disabled', async () => {
    const { created } = await storeWith(
      input({ targets: [{ targetId: ALARM_ROW }, { targetId: REGULAR_ROW }] }),
    )
    const all = migrate({ ...created, disabledTargetIds: [ALARM_ROW, REGULAR_ROW] }).rule
    expect(all.disabledTargetIds).toEqual([DEFAULT])
  })

  it('keeps the override of the enabled row when two overrides collide, and names the collision', async () => {
    const { created } = await storeWith(
      input({
        targets: [{ targetId: ALARM_ROW }, { targetId: REGULAR_ROW }],
        targetOverrides: { [ALARM_ROW]: { priority: 5 }, [REGULAR_ROW]: { priority: 2 } },
      }),
    )
    const done = migrate({ ...created, disabledTargetIds: [ALARM_ROW] })
    expect(done.rule.targetOverrides).toEqual({ [DEFAULT]: { priority: 2 } })
    expect(done.overrideConflicts).toEqual([DEFAULT])
  })

  it('an override already on the audience wins over one carried from a row', async () => {
    const { created } = await storeWith(
      input({
        targets: [{ targetId: ALARM_ROW }],
        targetOverrides: { [ALARM_ROW]: { priority: 5 }, [DEFAULT]: { priority: 2 } },
      }),
    )
    expect(migrate(created).rule.targetOverrides).toEqual({ [DEFAULT]: { priority: 2 } })
  })

  it('says a system-event rule on the default audience now reaches admins only', async () => {
    const { created } = await storeWith(input())
    expect(migrate(created).narrowsSystemEvents).toBe(false)
    expect(migrate({ ...created, delivery: 'system-event' }).narrowsSystemEvents).toBe(true)
  })
})

describe('NcRuleStore.migrateAudienceTargets', () => {
  it('persists the move, keeps the rest of the row, logs one line per rule, and a second run changes nothing', async () => {
    const recorder = makeLogRecorder()
    const { first, reload } = await storeWith(input(), recorder.logger)
    const before = first.get('rule-1')
    await first.migrateAudienceTargets()
    const after = first.get('rule-1')
    expect(after?.targets.map((t) => t.targetId)).toEqual([ADMINS, DEFAULT, GROUP])
    // The marker fields prove the rest of the row is untouched.
    expect(after?.updatedAt).toBe(before?.updatedAt)
    expect(after?.name).toBe('Parcel')
    const line = recorder.entries.find((e) => e.message.startsWith('notification rule moved'))
    expect(line?.message).toContain(`${ALARM_ROW} -> ${DEFAULT}`)
    expect(line?.extras?.meta).toMatchObject({ ruleId: 'rule-1' })
    const fresh = await reload()
    expect(fresh.get('rule-1')?.targets.map((t) => t.targetId)).toEqual([ADMINS, DEFAULT, GROUP])
    const settled = fresh.get('rule-1')
    await fresh.migrateAudienceTargets()
    expect(fresh.get('rule-1')).toBe(settled)
  })

  it('a row queued on an old id is judged by the audience the operator disabled', async () => {
    const { first } = await storeWith(input())
    await first.migrateAudienceTargets()
    await first.setRuleTargetEnabled('rule-1', DEFAULT, false)
    expect(first.isRuleTargetDisabled('rule-1', ALARM_ROW)).toBe(true)
    expect(first.isRuleTargetDisabled('rule-1', GROUP)).toBe(false)
  })
})
