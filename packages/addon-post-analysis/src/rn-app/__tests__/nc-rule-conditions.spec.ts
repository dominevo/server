import { NcRuleInputSchema, NcRuleUpdateInputSchema } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import {
  buildCreateInput,
  buildUpdateInput,
  draftFromRule,
  isDraftDirty,
  NcViewerRuleSchema,
} from '../nc-model.js'
import {
  choicesFrom,
  conditionsFromDraft,
  conditionsFromRule,
  mergeChoices,
  mergeConditions,
  parsePlateValues,
  toggleScoped,
  EMPTY_CONDITIONS,
} from '../nc-rule-conditions.js'

function rule(conditions: Record<string, unknown> = {}) {
  return NcViewerRuleSchema.parse({
    id: 'r1',
    name: 'R',
    enabled: true,
    delivery: 'immediate',
    conditions,
    targets: [{ targetId: 't1' }],
    media: {},
    throttle: { cooldownSec: 60, scope: 'rule-device', granularity: 'shared' },
    priority: 3,
    createdBy: 'u1',
    createdAt: 1,
    updatedAt: 1,
    readOnly: false,
  })
}
const OWN = ['t1']

describe('rule conditions', () => {
  it('reads what a stored rule has', () => {
    const d = conditionsFromRule(
      rule({
        zones: { ids: ['z1'] },
        identities: ['p1'],
        plates: { values: ['AB123CD'], maxDistance: 2 },
        minConfidence: 0.7,
      }).conditions,
    )
    expect(d).toMatchObject({
      zones: ['z1'],
      identities: ['p1'],
      platesOn: true,
      plateValues: 'AB123CD',
      plateDistance: 2,
      minConfidence: 0.7,
    })
  })

  it('an untouched draft is clean and an item lives on one side only', () => {
    const r = rule({ zones: { ids: ['z1'] } })
    const draft = draftFromRule(r, OWN)
    expect(isDraftDirty(draft, draftFromRule(r, OWN))).toBe(false)
    const moved = toggleScoped(draft.conditions, 'zones', 'exclude', 'z1')
    expect(moved.zones).toEqual([])
    expect(moved.zonesExclude).toEqual(['z1'])
    expect(isDraftDirty({ ...draft, conditions: moved }, draft)).toBe(true)
  })

  it('writes only non-empty keys, plates "any" included', () => {
    expect(conditionsFromDraft(EMPTY_CONDITIONS)).toEqual({})
    expect(conditionsFromDraft({ ...EMPTY_CONDITIONS, platesOn: true })).toEqual({
      plates: { values: [], maxDistance: 1 },
    })
    expect(parsePlateValues(' ab1 , ,cd2')).toEqual(['ab1', 'cd2'])
  })

  it('keeps the keys it does not own and drops the ones it emptied', () => {
    const stored = rule({
      zones: { ids: ['z1'] },
      classes: ['person'],
      crossing: 'enter',
    }).conditions
    const merged = mergeConditions(stored, EMPTY_CONDITIONS)
    expect(merged.zones).toBeUndefined()
    expect(merged.classes).toEqual(['person'])
    expect(merged.crossing).toEqual(stored.crossing)
  })

  it('sends valid create and update payloads', () => {
    const r = rule({ zones: { ids: ['z1'] }, crossing: 'enter' })
    const draft = draftFromRule(r, OWN)
    const edited = {
      ...draft,
      conditions: {
        ...draft.conditions,
        identitiesExclude: ['p9'],
        minDwellSeconds: 10,
        platesOn: true,
        plateValues: 'AB123CD',
      },
    }
    const update = buildUpdateInput(r, edited, OWN)
    expect(update.patch.conditions).toMatchObject({
      zones: { ids: ['z1'] },
      crossing: r.conditions.crossing,
      identitiesExclude: ['p9'],
      minDwellSeconds: 10,
      plates: { values: ['AB123CD'], maxDistance: 1 },
    })
    expect(NcRuleUpdateInputSchema.safeParse(update).success).toBe(true)
    const create = buildCreateInput({ ...edited, targetIds: ['t1'] })
    expect(NcRuleInputSchema.safeParse(create.rule).success).toBe(true)
  })

  it('lists choices defensively', () => {
    expect(
      choicesFrom([{ id: 'a', name: ' Door ' }, { id: 'a' }, { id: 'b' }, { nope: 1 }]),
    ).toEqual([])
    expect(choicesFrom([{ id: 'a', name: ' Door ' }, { id: 'a' }, { id: 'b' }])).toEqual([
      { id: 'a', name: 'Door' },
      { id: 'b', name: 'b' },
    ])
    expect(choicesFrom('x')).toEqual([])
    expect(
      mergeChoices([
        [{ id: 'a', name: 'A' }],
        [
          { id: 'a', name: 'Other' },
          { id: 'b', name: 'B' },
        ],
      ]),
    ).toEqual([
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ])
  })
})
