/**
 * The wire calls a timelapse / digest save, switch and delete make, validated against the schemas the hub
 * parses them with: the shared timelapse schemas, and the digest schemas (the app's local mirror, pinned to
 * the server's own below).
 */
import { describe, expect, it } from 'vitest'
import { TimelapseRuleInputSchema, TimelapseRulePatchSchema } from '@dominevo/types'
import {
  NcSummaryRuleInputSchema as ServerSummaryInputSchema,
  NcSummaryRulePatchSchema as ServerSummaryPatchSchema,
  NcSummaryRuleSchema as ServerSummaryRuleSchema,
} from '../../../notification-center/summary/summary-rule.js'
import { z } from 'zod'
import {
  NcSummaryRuleInputSchema,
  NcSummaryRulePatchSchema,
  NcSummaryRuleSchema,
} from '../nc-wire.js'
import {
  familyDeleteCall,
  familyEnabledCall,
  familyStatusKey,
  familyUpsertCall,
} from '../family-write.js'

const CREATE_INPUT = {
  name: 'Garden digest',
  enabled: true,
  deviceIds: [1, 2],
  window: { kind: 'motion', quietSeconds: 120, maxWindowSeconds: 1800 },
  targets: [{ targetId: 't1' }],
  priority: 3,
}

const FULL_RULE = {
  ...CREATE_INPUT,
  id: 's1',
  generatedAt: 5,
  ownerUserId: 'me',
  createdBy: 'me',
  createdAt: 1,
  updatedAt: 2,
}

describe('family write calls', () => {
  it('a digest create carries the rule and validates on the server input schema', () => {
    const call = familyUpsertCall('summary', {
      mode: 'create',
      rule: NcSummaryRuleInputSchema.parse(CREATE_INPUT),
    })
    expect(call.action).toBe('nc.upsertSummaryRule')
    const rule = z.object({ rule: z.unknown() }).parse(call.input).rule
    expect(ServerSummaryInputSchema.safeParse(rule).success).toBe(true)
    expect(NcSummaryRuleInputSchema.safeParse(rule).success).toBe(true)
  })

  it('a digest edit sends patch + clear only when it clears something', () => {
    const none = familyUpsertCall('summary', {
      mode: 'update',
      ruleId: 's1',
      patch: { name: 'x' },
      clear: [],
    })
    expect(none.input).toEqual({ ruleId: 's1', patch: { name: 'x' } })
    const some = familyUpsertCall('summary', {
      mode: 'update',
      ruleId: 's1',
      patch: {},
      clear: ['captionText'],
    })
    expect(some.input).toEqual({ ruleId: 's1', patch: {}, clear: ['captionText'] })
    expect(ServerSummaryPatchSchema.safeParse({ name: 'x' }).success).toBe(true)
    expect(NcSummaryRulePatchSchema.safeParse({ name: 'x' }).success).toBe(true)
  })

  it('a timelapse edit validates on the shared patch schema', () => {
    const call = familyUpsertCall('timelapse', {
      mode: 'update',
      ruleId: 'tl1',
      patch: { name: 'Dusk' },
      clear: ['template'],
    })
    expect(call.action).toBe('nc.upsertTimelapseRule')
    expect(TimelapseRulePatchSchema.safeParse({ name: 'Dusk' }).success).toBe(true)
    expect(call.input).toEqual({ ruleId: 'tl1', patch: { name: 'Dusk' }, clear: ['template'] })
    expect(TimelapseRuleInputSchema).toBeDefined()
  })

  it('the enable switch and delete name the right action per family', () => {
    expect(familyEnabledCall('timelapse', 'a', false)).toEqual({
      action: 'nc.upsertTimelapseRule',
      input: { ruleId: 'a', patch: { enabled: false } },
    })
    expect(familyDeleteCall('summary', 'b')).toEqual({
      action: 'nc.deleteSummaryRule',
      input: { ruleId: 'b' },
    })
  })

  it('a card says "nothing sent" until a window has been delivered', () => {
    expect(familyStatusKey(undefined)).toBe('v2.nc.family.never')
    expect(familyStatusKey(0)).toBe('v2.nc.family.never')
    expect(familyStatusKey(9)).toBe('v2.nc.family.last')
  })
})

describe('the nc-wire digest mirror matches the server schema', () => {
  // The server fills its defaults in (tiles, rank, barrier, captions, deliverEmpty); the mirror leaves them
  // absent ON PURPOSE so an untouched defaulted field is never written back. Everything the mirror DOES
  // return must therefore equal the server's value, and every field the stored rule carries must survive.
  it('parses a stored rule to values the server agrees with', () => {
    const mirror = NcSummaryRuleSchema.parse(FULL_RULE)
    const server = ServerSummaryRuleSchema.parse(FULL_RULE)
    expect(mirror).toEqual(expect.objectContaining(FULL_RULE))
    for (const [key, value] of Object.entries(mirror)) expect(server).toHaveProperty(key, value)
  })

  it('keeps every authored field the server keeps (zod strips unknown keys)', () => {
    const authored = {
      ...FULL_RULE,
      filters: { classes: ['person'], minImportance: 0.4 },
      template: { title: 'Digest', body: 'Body' },
      ai: { enabled: true, language: 'it', onFailure: 'skip' },
      maxTiles: 6,
      rank: 'dwell',
      captions: 'tiles',
      captionText: 'x',
      deliverEmpty: true,
    }
    const server = ServerSummaryRuleSchema.safeParse(authored)
    const mirror = NcSummaryRuleSchema.safeParse(authored)
    expect(server.success, JSON.stringify(server.error?.issues)).toBe(true)
    expect(mirror.success, JSON.stringify(mirror.error?.issues)).toBe(true)
    if (!server.success || !mirror.success) return
    const lost = Object.keys(server.data).filter((key) => key in authored && !(key in mirror.data))
    expect(lost).toEqual([])
    expect(mirror.data).toEqual(expect.objectContaining(authored))
  })

  it('refuses the same bad input as the server', () => {
    const bad = { ...CREATE_INPUT, priority: 9 }
    expect(ServerSummaryInputSchema.safeParse(bad).success).toBe(false)
    expect(NcSummaryRuleInputSchema.safeParse(bad).success).toBe(false)
  })
})
