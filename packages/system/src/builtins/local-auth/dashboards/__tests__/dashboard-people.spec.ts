/** Who is told the people of a dashboard, and what of them. */
import type { CapCaller } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ALICE, BOB, CAROL, doc, make, ROOT, type World, world } from './support.js'

const NAMES = { alice: 'Alice', bob: 'Bob' }
const OWNER = { userId: 'alice', displayName: 'Alice', isOwner: true }
const EDITOR = { userId: 'bob', displayName: 'Bob', isOwner: false }
const NAMELESS = { userId: 'carol', displayName: null, isOwner: false }

/** Alice's, which Bob may edit and Carol, who gave no name, may view. */
async function shared(removed: readonly string[] = []): Promise<{ w: World; id: string }> {
  const gone: string[] = []
  const w = await world({ names: NAMES, gone })
  const id = await make(w, ALICE, doc('Home', []))
  await w.share(id, 'bob', 'edit')
  await w.share(id, 'carol', 'view')
  gone.push(...removed)
  return { w, id }
}

const ask = async (caller: CapCaller, removed?: readonly string[]): Promise<unknown> => {
  const { w, id } = await shared(removed)
  return w.service.listPeople({ caller, id })
}

describe('the people of a dashboard', () => {
  it.each([
    ['its owner', ALICE],
    ['a person it is shared with for editing', BOB],
  ])('are told to %s, and a missing name is said to be missing', async (_who, caller) => {
    expect(await ask(caller)).toEqual({ status: 'ok', people: [OWNER, EDITOR, NAMELESS] })
  })

  it('are told to an administrator, with the username of who gave no name', async () => {
    const people = [OWNER, EDITOR, { ...NAMELESS, displayName: 'carol@login' }]
    expect(await ask(ROOT)).toEqual({ status: 'ok', people })
  })

  it.each([
    ['a person who may only view it', CAROL],
    ['a stranger', { userId: 'erin', isAdmin: false }],
  ])('are not told to %s', async (_who, caller) => {
    expect(await ask(caller)).toEqual({ status: 'not-found' })
  })

  it('leave out an account that is gone, the owner included', async () => {
    expect(await ask(ALICE, ['bob'])).toEqual({ status: 'ok', people: [OWNER, NAMELESS] })
    expect(await ask(BOB, ['alice'])).toEqual({ status: 'ok', people: [EDITOR, NAMELESS] })
  })

  it('are not found for a dashboard that is not there', async () => {
    const w = await world()
    expect(await w.service.listPeople({ caller: ROOT, id: 'nothing1' })).toEqual({
      status: 'not-found',
    })
  })

  it('takes a name of blanks for no name', async () => {
    const w = await world({ names: { alice: '  ' } })
    const id = await make(w, ALICE, doc('Home', []))
    expect(await w.service.listPeople({ caller: ALICE, id })).toEqual({
      status: 'ok',
      people: [{ ...OWNER, displayName: null }],
    })
  })
})
