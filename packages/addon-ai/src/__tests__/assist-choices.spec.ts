/** What each person picked (planning#1665): theirs alone, and never more than they are offered. */
import type { AiAssistChoices, CapCaller } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ALICE, type AssistWorld, BOB, makeAssistWorld } from './support/assist-world.js'

const NOTHING: AiAssistChoices = {
  chat: 'auto',
  talk: 'auto',
  read: 'auto',
  'make-pictures': 'auto',
  notAvailable: [],
  ownFirst: true,
}
const REFUSED = { status: 'refused', reason: 'model-not-available' }
const idOf = async (w: AssistWorld): Promise<string> => {
  const read = await w.provider.getAvailability({ caller: ALICE })
  return (read.state === 'available' && read.chat?.models?.[0]?.id) || 'none'
}
const choicesOf = (w: AssistWorld, caller: CapCaller = ALICE) => w.provider.getChoices({ caller })

describe('the choices of a person', () => {
  it('are Automatic for everything until they pick, and their own', async () => {
    const w = await makeAssistWorld()
    expect(await choicesOf(w)).toEqual(NOTHING)
    const model = await idOf(w)
    expect(await w.provider.setChoice({ ability: 'chat', choice: model, caller: ALICE })).toEqual({
      status: 'saved',
    })
    await w.provider.setOwnFirst({ ownFirst: false, caller: ALICE })
    expect(await choicesOf(w)).toEqual({ ...NOTHING, chat: model, ownFirst: false })
    expect(await choicesOf(w, BOB)).toEqual(NOTHING)
    expect(await choicesOf(w.restart())).toMatchObject({ chat: model })
  })

  it('two writes at once lose neither', async () => {
    const w = await makeAssistWorld()
    const model = await idOf(w)
    await Promise.all([
      w.provider.setChoice({ ability: 'chat', choice: model, caller: ALICE }),
      w.provider.setOwnFirst({ ownFirst: false, caller: ALICE }),
    ])
    expect(await choicesOf(w)).toMatchObject({ chat: model, ownFirst: false })
  })

  it('a model that is not offered cannot be picked, and one that is gone stays what they chose, marked', async () => {
    const w = await makeAssistWorld()
    const model = await idOf(w)
    const pick = (ability: string, choice: string) =>
      w.provider.setChoice({ ability, choice, caller: ALICE })
    expect(await pick('chat', 'm-unknown')).toEqual(REFUSED)
    // Only a conversation has models to pick from.
    expect(await pick('talk', model)).toEqual(REFUSED)
    expect(await pick('talk', 'auto')).toEqual({ status: 'saved' })
    await pick('chat', model)
    await w.putProfile({ id: 'p', enabled: false })
    expect(await choicesOf(w)).toEqual({ ...NOTHING, chat: model, notAvailable: ['chat'] })
    await w.putProfile({ id: 'p' })
    expect(await choicesOf(w)).toEqual({ ...NOTHING, chat: model })
    await w.store.delete('p')
    expect(await choicesOf(w)).toEqual({ ...NOTHING, chat: model, notAvailable: ['chat'] })
    expect(await pick('chat', 'auto')).toEqual({ status: 'saved' })
    expect(await choicesOf(w)).toEqual(NOTHING)
  })

  it('a word this build does not know is refused, and one that is stored is kept and ignored', async () => {
    const w = await makeAssistWorld()
    expect(
      await w.provider.setChoice({ ability: 'sing-along', choice: 'auto', caller: ALICE }),
    ).toEqual(REFUSED)
    const stored = { choices: { 'sing-along': 'm-of-tomorrow' }, ownFirst: false }
    w.world.seed('assist-choices', { id: 'alice', data: stored })
    expect(await choicesOf(w)).toEqual({ ...NOTHING, ownFirst: false })
    const model = await idOf(w)
    await w.provider.setChoice({ ability: 'chat', choice: model, caller: ALICE })
    expect(w.world.tables.get('assist-choices')?.get('alice')?.data).toEqual({
      choices: { 'sing-along': 'm-of-tomorrow', chat: model },
      ownFirst: false,
    })
  })

  it('are of a person who signed in: a token or a device reads none and writes none', async () => {
    const w = await makeAssistWorld()
    const model = await idOf(w)
    const others: readonly CapCaller[] = [
      { userId: 'alice', isAdmin: false },
      { ...ALICE, deviceBinding: 7 },
      { ...ALICE, viaToken: true },
    ]
    for (const caller of others) {
      expect(await w.provider.setChoice({ ability: 'chat', choice: model, caller })).toEqual(
        REFUSED,
      )
      await w.provider.setOwnFirst({ ownFirst: false, caller })
    }
    expect(await choicesOf(w)).toEqual(NOTHING)
    await w.provider.setOwnFirst({ ownFirst: false, caller: ALICE })
    for (const caller of others) expect(await choicesOf(w, caller)).toEqual(NOTHING)
  })
})
