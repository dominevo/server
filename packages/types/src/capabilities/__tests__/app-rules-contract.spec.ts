/** The frozen shapes of the rules of the apps (planning#1504), and the fixture the apps test with. */
import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { appRulesCapability } from '../app-rules.cap.js'
import {
  RuleChangeResultSchema,
  RuleKindSchema,
  RuleTargetsSchema,
} from '../notification-source.cap.js'
import { ruleDevicesOf } from '../source-rule-devices.js'
import fixture from './fixtures/app-rules-contract.json'

const { methods } = appRulesCapability

describe('the fixture is the contract', () => {
  // Parsed and compared: a field this schema does not know would be dropped, and seen here.
  const cases: readonly (readonly [string, z.ZodType, unknown])[] = [
    ['listSources input', methods.listSources.input, fixture.inputs.listSources],
    ['list input', methods.list.input, fixture.inputs.list],
    ['save input', methods.save.input, fixture.inputs.save],
    ['setEnabled input', methods.setEnabled.input, fixture.inputs.setEnabled],
    ['delete input', methods.delete.input, fixture.inputs.delete],
    ['test input', methods.test.input, fixture.inputs.test],
    ['listSources', methods.listSources.output, fixture.listSources],
    [
      'listSources, targets unread',
      methods.listSources.output,
      fixture.listSourcesTargetsUnread,
    ],
    ['list', methods.list.output, fixture.list],
    ...Object.entries(fixture.changes).map(
      ([name, answer]) => [`change: ${name}`, RuleChangeResultSchema, answer] as const,
    ),
  ]
  it.each(cases)('%s', (_name, schema, example) => {
    expect(schema.parse(example)).toEqual(example)
  })

  it('has an example of every status', () => {
    const statuses = Object.values(fixture.changes).map((answer) => answer.status)
    const known = RuleChangeResultSchema.options.map((option) => option.shape.status.value)
    expect([...new Set(statuses)].toSorted()).toEqual([...known].toSorted())
  })
})

describe('targets', () => {
  it('all of the owner’s devices is a value of its own, and no list is not "none"', () => {
    expect(RuleTargetsSchema.parse({ kind: 'own-devices' })).toEqual({ kind: 'own-devices' })
    expect(RuleTargetsSchema.safeParse({ kind: 'ids' }).success).toBe(false)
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
