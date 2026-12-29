/**
 * The two doors a person's own account could be asked through. What a list said a moment ago is no
 * permission at the one, and the other, which is the house's, never opens.
 */
import { type LlmProfile, LlmProfileSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { PeopleOps } from '../provider.js'
import { ownProfileIdOf } from '../own/own-ids.js'
import { ALICE, type AssistWorld, BOB, makeAssistWorld } from './support/assist-world.js'
import { type FakeService, GOOD_KEY, makeFakeService } from './support/fake-service.js'

const LARGE = 'mistral-large-latest'

interface Linked {
  readonly w: AssistWorld
  readonly service: FakeService
  readonly accountId: string
  readonly own: { readonly userId: string; readonly accountId: string; readonly name: string }
}

async function linked(): Promise<Linked> {
  const service = makeFakeService()
  const w = await makeAssistWorld({ ownWire: service.wire })
  const tested = await w.provider.testOwnKey({ service: 'mistral', key: GOOD_KEY, caller: ALICE })
  if (tested.status !== 'works') throw new Error(tested.status)
  const added = await w.provider.addOwnAccount({
    service: 'mistral',
    key: GOOD_KEY,
    models: tested.models.filter(({ label }) => label === 'Mistral Large').map(({ id }) => id),
    usesYourData: false,
    caller: ALICE,
  })
  if (added.status !== 'saved') throw new Error(added.status)
  const { accountId } = added
  return { w, service, accountId, own: { userId: 'alice', accountId, name: 'Mistral' } }
}

const profileOf = (accountId: string, model = LARGE): LlmProfile =>
  LlmProfileSchema.parse({
    id: ownProfileIdOf(accountId),
    name: 'Mistral Large',
    kind: 'openai-compatible',
    addonId: 'ai',
    enabled: true,
    model,
    abilities: [{ ability: 'chat', origin: 'table', on: true, test: null }],
    providerConfig: { baseUrl: 'https://api.mistral.ai/v1' },
    providerType: 'mistral',
  })

async function ask(
  ops: PeopleOps,
  profile: LlmProfile,
  signal: AbortSignal = new AbortController().signal,
): Promise<string> {
  const outcome = await ops.stream(
    { profile, system: 's', history: [], prompt: 'hello', maxTokens: 10 },
    {
      signal,
      connectTimeoutMs: 1_000,
      firstTokenTimeoutMs: 1_000,
      onConnected: () => undefined,
    },
  )
  return outcome.kind
}

describe('the calls on an account', () => {
  it('go out for its person, on a model they ticked', async () => {
    const { w, service, accountId, own } = await linked()
    expect(await ask(w.ownCalls.for('alice', own), profileOf(accountId))).toBe('open')
    expect(service.chats().map(({ key }) => key)).toEqual([GOOD_KEY])
  })

  it('do not go out for somebody else, whoever the account is said to be of', async () => {
    const { w, service, accountId, own } = await linked()
    const { userId: bob } = BOB
    if (bob === undefined) throw new Error('bob has no id')
    expect(await ask(w.ownCalls.for(bob, own), profileOf(accountId))).toBe('provider-error')
    expect(await ask(w.ownCalls.for(bob, { ...own, userId: bob }), profileOf(accountId))).toBe(
      'provider-error',
    )
    expect(service.chats()).toEqual([])
  })

  it('do not go out on a model that is not ticked', async () => {
    const { w, service, accountId, own } = await linked()
    const unticked = profileOf(accountId, 'mistral-small-latest')
    expect(await ask(w.ownCalls.for('alice', own), unticked)).toBe('provider-error')
    expect(service.chats()).toEqual([])
  })
})

describe('a call that is stopped while the account is being asked about', () => {
  it('does not go out', async () => {
    const { w, service, accountId, own } = await linked()
    const stop = new AbortController()
    const real = w.world.keychain.access.resolve
    Object.assign(w.world.keychain.access, {
      resolve: async (refs: readonly string[]) => {
        const read = await real(refs)
        stop.abort()
        return read
      },
    })
    const ops = w.ownCalls.for('alice', own)
    expect(await ask(ops, profileOf(accountId), stop.signal)).toBe('network')
    expect(service.chats()).toEqual([])
  })
})

describe('the calls of the house', () => {
  it('run nothing on an account of a person, in either way they have', async () => {
    const { w, accountId } = await linked()
    const profile = profileOf(accountId)
    expect(await ask(w.people, profile)).toBe('unsupported')
    const ran = await w.people.run({
      profile,
      system: 's',
      prompt: 'hello',
      requestId: 'r',
    })
    expect(ran).toMatchObject({ ok: false, code: 'adapter-error' })
    expect(w.calls).toEqual([])
    expect(w.streams).toEqual([])
  })
})
