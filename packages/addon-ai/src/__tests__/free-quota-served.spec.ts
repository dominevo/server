/**
 * An account for its free quota only, in the Automatic lists (planning#1665): it enters none until a
 * quota is declared for it, and leaves the walk, by name, when the declaration goes.
 */
import type { AccountQuota } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { ALICE, CLOUD_PROFILE, P, requestId, writeOf } from './support/assist-world.js'
import { type ChatWorld, linesOf, makeChatWorld, says, yesTo } from './support/chat-world.js'

const open: ChatWorld[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()))
})

const DAILY: AccountQuota['windows'] = [
  { counts: 'requests', period: 'day', limit: 5, reset: { kind: 'rolling' } },
]

async function world() {
  const home = { id: 'h', name: 'At home', baseUrl: 'http://box.lan:11434/v1' }
  const c = await makeChatWorld({
    profile: CLOUD_PROFILE,
    online: true,
    more: [home],
    stream: says(['Hello.']),
  })
  open.push(c)
  const declare = async (quota: AccountQuota | null): Promise<void> => {
    const found = (await c.w.llm.listProviders({})).find(({ online }) => online)
    if (found === undefined) throw new Error('no provider online')
    const { addonId, id, name, providerType, providerConfig } = found
    await c.w.llm.saveProvider({ addonId, id, name, providerType, providerConfig, quota })
  }
  const verdict = async () =>
    (await c.w.provider.getPolicy({})).verdict.profiles.find(({ model }) => model === P)
  return { c, declare, verdict }
}

describe('an account for its free quota only', () => {
  it('without a declared quota is not used: the administrator is told, the next one answers', async () => {
    const { c, declare, verdict } = await world()
    const accepted = await yesTo(c)
    await declare({ freeOnly: true, windows: [] })
    expect(await verdict()).toMatchObject({ blockedBy: 'quota-not-declared' })
    const ask = {
      requestId: requestId(),
      turns: [{ role: 'person', text: 'Hello' }],
      languages: ['en'],
      accepted,
    }
    expect((await linesOf(await c.post({ request: ask }))).at(-1)).toMatchObject({
      type: 'done',
      model: { label: 'At home' },
    })
    await declare({ freeOnly: true, windows: DAILY })
    expect(await verdict()).toMatchObject({ blockedBy: null })
    expect(await c.w.provider.getAvailability({ caller: ALICE })).toMatchObject({
      chat: { text: [{ reach: 'hub-cloud', usesYourData: true }, { reach: 'hub-local' }] },
    })
  })

  it('cannot be put in a list before, and the save says which model', async () => {
    const { c, declare } = await world()
    const write = writeOf(await c.w.provider.getPolicy({}))
    const out = { ...write, automatic: { chat: [] } }
    expect(await c.w.provider.setPolicy(out)).toEqual({ status: 'saved' })
    await declare({ freeOnly: true, windows: [] })
    const again = async () => ({
      ...write,
      revision: (await c.w.provider.getPolicy({})).revision,
    })
    expect(await c.w.provider.setPolicy(await again())).toEqual({
      status: 'refused',
      reason: 'quota-not-declared',
      models: [P],
    })
    await declare({ freeOnly: true, windows: DAILY })
    expect(await c.w.provider.setPolicy(await again())).toEqual({ status: 'saved' })
  })

  it('a limit for another model is none for this one', async () => {
    const { declare, verdict } = await world()
    await declare({ freeOnly: true, windows: DAILY.map((one) => ({ ...one, scope: 'other' })) })
    expect(await verdict()).toMatchObject({ blockedBy: 'quota-not-declared' })
  })
})
