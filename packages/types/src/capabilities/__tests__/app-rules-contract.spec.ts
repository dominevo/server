/** The frozen shapes of the rules of the apps (planning#1504), and the fixture the apps test with. */
import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import {
  APP_RULE_REFUSAL_CODES,
  AppRuleSchema,
  appRulesCapability,
  AppRuleSourcesSchema,
  AppRuleTargetsSchema,
} from '../app-rules.cap.js'
import {
  RuleChangeResultSchema,
  RuleKindSchema,
  RuleTargetsSchema,
  SourceRuleListSchema,
  SourceRuleSchema,
} from '../notification-source.cap.js'
import { ruleDevicesOf } from '../source-rule-devices.js'
import { appRulesContractFixture as fixture } from '../../testing.js'

const { methods } = appRulesCapability

describe('the fixture is the contract', () => {
  // Parsed and compared: a field this schema does not know would be dropped, and seen here.
  const cases: readonly (readonly [string, z.ZodType, unknown])[] = [
    ['listSources input', methods.listSources.input, fixture.inputs.listSources],
    [
      'listSources input, for another',
      methods.listSources.input,
      fixture.inputs.listSourcesForOther,
    ],
    ['list input', methods.list.input, fixture.inputs.list],
    ['save input', methods.save.input, fixture.inputs.save],
    ['save input, a new rule', methods.save.input, fixture.inputs.saveNew],
    ['save input, for another', methods.save.input, fixture.inputs.saveNewForOther],
    ['setEnabled input', methods.setEnabled.input, fixture.inputs.setEnabled],
    ['delete input', methods.delete.input, fixture.inputs.delete],
    ['test input', methods.test.input, fixture.inputs.test],
    ['test input, for another', methods.test.input, fixture.inputs.testForOther],
    ['listSources, administrator', methods.listSources.output, fixture.listSourcesForAdministrator],
    ['listSources', methods.listSources.output, fixture.listSources],
    ['listSources, targets unread', methods.listSources.output, fixture.listSourcesTargetsUnread],
    ['list', methods.list.output, fixture.list],
    ['list, administrator', methods.list.output, fixture.listForAdministrator],
    ['a rule to all devices of its owner', AppRuleSchema, fixture.ruleToOwnDevices],
    ['the rules of an addon', SourceRuleListSchema, fixture.sourceListRules],
    ...Object.entries(fixture.changes).map(
      ([name, answer]) => [`change: ${name}`, RuleChangeResultSchema, answer] as const,
    ),
  ]
  it.each(cases)('%s', (_name, schema, example) => {
    expect(schema.parse(example)).toEqual(example)
  })

  it('has examples of what cannot be read, each refused by the schema of one item', () => {
    const { ruleWithUnknownTargets, ruleDamaged, kindOfALaterVersion } = fixture.unreadable
    const targets = AppRuleSchema.safeParse(ruleWithUnknownTargets)
    expect(targets.error?.issues.map((issue) => issue.path)).toEqual([['targets', 'kind']])
    expect(AppRuleSchema.safeParse(ruleDamaged).success).toBe(false)
    const kind = RuleKindSchema.safeParse(kindOfALaterVersion)
    expect(kind.error?.issues.map((issue) => issue.path)).toEqual([['cardinality']])
  })

  it('has the shapes an app must know apart', () => {
    const { changes, inputs, list, listSources } = fixture
    expect('id' in inputs.saveNew).toBe(false)
    expect(APP_RULE_REFUSAL_CODES).toContain(changes['refused-unreadable'].code)
    expect(list.rules.map((rule) => rule.targets.kind)).toContain('not-shown')
    const kinds = AppRuleSourcesSchema.parse(listSources).sources.flatMap((source) => source.kinds)
    const reminders = kinds.find((kind) => kind.kindId === 'reminders')
    expect(reminders).toMatchObject({
      cardinality: 'one-per-person',
      defaults: { suggestedReminders: [{ minutesBefore: 30 }] },
    })
  })

  it('has an example of every status', () => {
    const statuses = Object.values(fixture.changes).map((answer) => answer.status)
    const known = RuleChangeResultSchema.options.map((option) => option.shape.status.value)
    expect([...new Set(statuses)].toSorted()).toEqual([...known].toSorted())
  })
})

describe('targets', () => {
  it('a reminder rule nobody chose a device for sends to none', () => {
    const reminders = fixture.list.rules.find((rule) => rule.kindId === 'reminders')
    expect(reminders?.config).toMatchObject({ destinationIds: [] })
    expect(reminders?.targets).toEqual({ kind: 'ids', ids: [] })
  })

  it('all of the owner’s devices is a value of its own, and no list is not "none"', () => {
    expect(RuleTargetsSchema.parse({ kind: 'own-devices' })).toEqual({ kind: 'own-devices' })
    expect(RuleTargetsSchema.safeParse({ kind: 'ids' }).success).toBe(false)
  })
})

describe('targets that are not shown', () => {
  const [, , house] = fixture.list.rules

  it('are for a screen; from an addon they are no rule', () => {
    expect(AppRuleTargetsSchema.parse({ kind: 'not-shown' })).toEqual({ kind: 'not-shown' })
    expect(RuleTargetsSchema.safeParse({ kind: 'not-shown' }).success).toBe(false)
    expect(SourceRuleSchema.safeParse(house).success).toBe(false)
    expect(RuleChangeResultSchema.safeParse({ status: 'saved', rule: house }).success).toBe(false)
  })

  it('a misspelt target field makes the kind unreadable', () => {
    const [kind] = fixture.listSourcesForAdministrator.sources[0]?.kinds ?? []
    expect(RuleKindSchema.safeParse(kind).success).toBe(true)
    const wrong = RuleKindSchema.safeParse({ ...kind, targetFields: ['phones', 'phnes'] })
    expect(wrong.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [['targetFields'], "'phnes' is neither a field of the form nor a default"],
    ])
  })
})

describe('the devices a rule names', () => {
  const kind = fixture.listSources.sources[1]?.kinds[0]

  it('a misspelt device field makes the kind unreadable', () => {
    expect(RuleKindSchema.safeParse(kind).success).toBe(true)
    const wrong = RuleKindSchema.safeParse({ ...kind, deviceFields: ['windows', 'windwos'] })
    expect(wrong.error?.issues.map((issue) => issue.message)).toEqual([
      "'windwos' is neither a field of the form nor a default",
    ])
  })

  it('reads one id, a list, and digits; says which field holds something else', () => {
    const config = { one: 7, many: [8, '9', 7], none: null, empty: [], odd: ['x', 3], other: 99 }
    const fields = ['one', 'many', 'none', 'empty', 'odd', 'absent']
    expect(ruleDevicesOf(fields, config)).toEqual({
      deviceIds: [7, 8, 9, 3],
      unreadable: ['odd'],
    })
    expect(ruleDevicesOf(undefined, config)).toEqual({ deviceIds: [], unreadable: [] })
  })
})
