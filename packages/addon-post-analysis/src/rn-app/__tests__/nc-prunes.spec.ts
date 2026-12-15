import { describe, expect, it } from 'vitest'
import { NcPruneRecordSchema, pruneBannerFor, type NcPruneRecord } from '../nc-prunes.js'

function prune(over: Partial<NcPruneRecord> = {}): NcPruneRecord {
  return NcPruneRecordSchema.parse({
    kind: 'rule',
    ruleId: 'r1',
    subjectKind: 'device',
    subject: '12',
    field: 'devices',
    outcome: 'kept-disabled',
    at: 1000,
    source: 'event',
    ...over,
  })
}

describe('pruneBannerFor', () => {
  it('names the prune that switched the rule off', () => {
    expect(pruneBannerFor([prune()], 'rule', 'r1', false, 500)?.subject).toBe('12')
  })
  it('says nothing once the rule is back on', () => {
    expect(pruneBannerFor([prune()], 'rule', 'r1', true, 500)).toBeNull()
  })
  it('says nothing for a rule edited after the last prune write', () => {
    expect(pruneBannerFor([prune()], 'rule', 'r1', false, 2000)).toBeNull()
  })
  it('does not blame a deletion for a rule the person had already switched off', () => {
    expect(pruneBannerFor([prune({ outcome: 'kept' })], 'rule', 'r1', false, 500)).toBeNull()
  })
  it('keeps to the rule and the family it asks about', () => {
    expect(pruneBannerFor([prune({ kind: 'timelapse' })], 'rule', 'r1', false, 500)).toBeNull()
    expect(pruneBannerFor([prune({ ruleId: 'r2' })], 'rule', 'r1', false, 500)).toBeNull()
  })
  it('shows the latest kept-disabled prune', () => {
    const latest = prune({ at: 1500, subject: "99" })
    expect(pruneBannerFor([prune(), latest], 'rule', 'r1', false, 500)).toBe(latest)
  })
})
