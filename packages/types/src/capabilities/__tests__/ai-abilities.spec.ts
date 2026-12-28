import { describe, expect, it } from 'vitest'
import {
  type AiAbilityState,
  type AiAbilityTest,
  AiModelRefSchema,
  abilitiesOf,
  abilityIsOn,
  afterTest,
  instanceOfRef,
  mayBeSwitchedOn,
  modelRefOf,
  onAnotherModel,
  withAbility,
} from '../ai-abilities.js'

const state = (over: Partial<AiAbilityState> = {}): AiAbilityState => ({
  ability: 'pictures',
  origin: 'table',
  on: true,
  test: null,
  ...over,
})
const test = (outcome: AiAbilityTest['outcome']): AiAbilityTest => ({
  outcome,
  at: 1,
  ms: 2,
  model: 'm',
})

describe('abilities (planning#1665)', () => {
  it('no entry is off, and a declared one is off even when it is stored as on', () => {
    expect(abilityIsOn([], 'pictures')).toBe(false)
    expect(abilityIsOn([state()], 'chat')).toBe(false)
    expect(abilityIsOn([state()], 'pictures')).toBe(true)
    expect(abilityIsOn([state({ on: false })], 'pictures')).toBe(false)
    expect(abilityIsOn([state({ origin: 'declared' })], 'pictures')).toBe(false)
  })

  it('a pass makes a declared ability a tested one, and switches it on', () => {
    const declared = state({ origin: 'declared', on: false })
    expect(mayBeSwitchedOn(declared)).toBe(false)
    expect(afterTest(declared, test('passed'))).toMatchObject({ origin: 'tested', on: true })
    expect(afterTest(declared, test('failed'))).toMatchObject({ origin: 'declared', on: false })
  })

  it('a failure switches any ability off, and only a pass brings it back', () => {
    const failed = afterTest(state(), test('failed'))
    expect(failed).toMatchObject({ origin: 'table', on: false })
    expect(mayBeSwitchedOn(failed)).toBe(false)
    expect(afterTest(failed, test('passed')).on).toBe(true)
  })

  it('a model the table calls text-only needs a pass before pictures are switched on', () => {
    const carried = state({ origin: 'server', on: false })
    expect(mayBeSwitchedOn(carried)).toBe(true)
    expect(mayBeSwitchedOn(carried, { tableSaysNo: true })).toBe(false)
    const tested = { ...carried, test: test('passed') }
    expect(mayBeSwitchedOn(tested, { tableSaysNo: true })).toBe(true)
  })

  it('a pass leaves off what an administrator switched off', () => {
    expect(afterTest(state({ on: false }), test('passed')).on).toBe(false)
  })

  it('another model turns a tested ability back into a declared one, off', () => {
    const tested = afterTest(state({ origin: 'declared', on: false }), test('passed'))
    expect(onAnotherModel(tested)).toEqual(state({ origin: 'declared', on: false }))
    expect(onAnotherModel(state({ test: test('passed') }))).toEqual(state())
  })

  it('a word this build does not know is kept, and a reference names its addon', () => {
    const unknown = state({ ability: 'smell' })
    expect(abilitiesOf([unknown])).toEqual([unknown])
    expect(AiModelRefSchema.safeParse(modelRefOf('ai', 'p:1')).success).toBe(true)
    expect(AiModelRefSchema.safeParse('p1').success).toBe(false)
    expect(instanceOfRef('ai:p:1', 'ai')).toBe('p:1')
    expect(instanceOfRef('other:p1', 'ai')).toBeNull()
  })

  it('replaces one entry, adds a new one, and reads anything else than a list as nothing', () => {
    const chat = state({ ability: 'chat' })
    expect(withAbility([chat], state())).toEqual([chat, state()])
    expect(withAbility([chat, state()], state({ on: false }))[1]?.on).toBe(false)
    expect(abilitiesOf([chat])).toEqual([chat])
    expect(abilitiesOf('true')).toEqual([])
  })
})
