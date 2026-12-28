/** What a profile can do, and who says so (planning#1665): at a save, and by an administrator. */
import { type AiAbilityState, abilityIsOn } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type AbilitiesInput, abilitiesForSave } from '../abilities/derive.js'
import { type AssistWorld, makeAssistWorld } from './support/assist-world.js'
import { SEES, TEXT_ONLY } from './support/profile.js'

const input = (over: Partial<AbilitiesInput> = {}): AbilitiesInput => ({
  before: null,
  model: 'm',
  providerId: 'prov',
  pictures: null,
  answers: null,
  ...over,
})
const passed = { outcome: 'passed' as const, at: 1, ms: 1, model: 'm' }
const tested: AiAbilityState = { ability: 'pictures', origin: 'tested', on: true, test: passed }
const WAITING: AiAbilityState = { ability: 'chat', origin: 'declared', on: false, test: null }
const before = (...abilities: readonly AiAbilityState[]) => ({
  model: 'm',
  providerId: 'prov',
  abilities: [...abilities],
})
const picturesOf = (states: readonly AiAbilityState[]) =>
  states.find(({ ability }) => ability === 'pictures')

describe('at a save', () => {
  const known = { answers: 'table', pictures: { origin: 'table', sees: true } } as const

  it('a model its server or the table knows answers, and looks at pictures when they say so', () => {
    expect(abilitiesForSave(input(known))).toEqual(SEES)
    expect(
      abilitiesForSave(input({ ...known, pictures: { origin: 'table', sees: false } })),
    ).toEqual(TEXT_ONLY)
  })

  it('a model nobody knows does nothing until a test proves it, chat included', () => {
    const states = abilitiesForSave(input())
    expect(states).toEqual([WAITING])
    expect(abilitiesForSave(input({ before: before(...states), ...known }))).toEqual(SEES)
  })

  it('what a table knows of the first model is not said of another one', () => {
    expect(abilitiesForSave(input({ before: before(...TEXT_ONLY), model: 'n' }))).toEqual([WAITING])
  })

  it('the same model keeps what was tested, and what was switched off', () => {
    expect(picturesOf(abilitiesForSave(input({ before: before(tested) })))).toEqual(tested)
    const off: AiAbilityState = { ability: 'pictures', origin: 'table', on: false, test: null }
    const pictures = { origin: 'table', sees: true } as const
    expect(picturesOf(abilitiesForSave(input({ before: before(off), pictures })))).toEqual(off)
  })

  it('another model: what a test proved is a declaration again, and is off', () => {
    const states = abilitiesForSave(input({ before: before(tested), model: 'n' }))
    expect(picturesOf(states)).toEqual({
      ability: 'pictures',
      origin: 'declared',
      on: false,
      test: null,
    })
  })

  it('another model: what the table said of the first one is gone', () => {
    expect(picturesOf(abilitiesForSave(input({ before: before(...SEES), model: 'n' })))).toBe(
      undefined,
    )
  })
})

describe('an administrator', () => {
  const say = (w: AssistWorld, on: boolean, ability: 'chat' | 'pictures' = 'pictures') =>
    w.llm.declareAbility({ addonId: 'ai', profileId: 'p', ability, on })
  const seen = async (w: AssistWorld) =>
    abilityIsOn((await w.store.getById('p'))?.abilities ?? [], 'pictures')

  it('who declares an ability does not switch it on: it waits for a test', async () => {
    const w = await makeAssistWorld()
    expect(await say(w, true)).toEqual({
      status: 'saved',
      state: { ability: 'pictures', origin: 'declared', on: false, test: null },
    })
    expect(await say(w, true)).toEqual({ status: 'refused', reason: 'test-needed' })
    expect(await seen(w)).toBe(false)
  })

  it('may switch off and on again what the table says', async () => {
    const w = await makeAssistWorld({ profile: { id: 'p', abilities: SEES } })
    await say(w, false)
    expect(await seen(w)).toBe(false)
    await say(w, true)
    expect(await seen(w)).toBe(true)
  })

  /** The picture switch of before, when it was off, is kept as `server`, off, with no test. */
  it('needs the test for pictures switched off before, on a model the table calls text-only', async () => {
    const carried: AiAbilityState = { ability: 'pictures', origin: 'server', on: false, test: null }
    const world = async (model: string) => {
      const w = await makeAssistWorld({
        profile: { id: 'p', model, abilities: [...TEXT_ONLY, carried] },
      })
      const stored = await w.store.providers.getById('prov-p')
      if (stored === null) throw new Error('not stored')
      await w.store.providers.upsert({ ...stored, providerType: 'mistral' })
      return w
    }
    const textOnly = await world('magistral-medium-latest')
    expect(await say(textOnly, true)).toEqual({ status: 'refused', reason: 'test-needed' })
    expect(await say(textOnly, false)).toMatchObject({ status: 'saved' })
    expect(await seen(textOnly)).toBe(false)
    const unknown = await world('a-model-no-table-knows')
    expect(await say(unknown, true)).toMatchObject({ status: 'saved', state: { on: true } })
  })

  it('switches off a chat, and people are not served with that model', async () => {
    const w = await makeAssistWorld()
    await say(w, false, 'chat')
    expect((await w.provider.getPolicy({})).verdict).toMatchObject({
      servedToPeople: false,
      profiles: [{ blockedBy: 'ability-off' }],
    })
  })

  it('cannot switch on the chat of a model nobody knows: it waits for a test', async () => {
    const w = await makeAssistWorld({ profile: { id: 'p', abilities: [WAITING] } })
    expect(await say(w, true, 'chat')).toEqual({ status: 'refused', reason: 'test-needed' })
  })

  it('is told of a profile that is gone', async () => {
    const w = await makeAssistWorld({ profile: null })
    expect(await say(w, true)).toEqual({ status: 'refused', reason: 'profile-missing' })
  })
})
