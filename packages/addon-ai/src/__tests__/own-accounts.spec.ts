/**
 * People's own AI accounts (planning#1699, D1320): who may do what with whose, where a key goes and
 * where it never shows. Over the real records facade and provider, with a fake service.
 */
import {
  AiOwnAddInputSchema,
  AiOwnKeyInputSchema,
  type CapCaller,
  isPersonalRecordKind,
  type IAiAssistProvider,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  ALICE,
  type AssistWorld,
  type AssistWorldOptions,
  BOB,
  EVERYBODY,
  makeAssistWorld,
  storedText,
} from './support/assist-world.js'
import {
  BAD_KEY,
  type FakeService,
  GOOD_KEY,
  lists,
  makeFakeService,
  OTHER_GOOD_KEY,
} from './support/fake-service.js'

const ADMIN: CapCaller = { userId: 'root', isAdmin: true, interactive: true }
/** A token of Alice's: the hub names her, and no feature. */
const TOKEN: CapCaller = {
  userId: 'alice',
  isAdmin: false,
  viaToken: true,
  features: ['ai.assist'],
}
const KIND = 'personal-ai-accounts'
const MISTRAL = { service: 'mistral', key: GOOD_KEY }

interface World {
  readonly w: AssistWorld
  readonly service: FakeService
}

async function world(options: AssistWorldOptions = {}): Promise<World> {
  const service = makeFakeService()
  const w = await makeAssistWorld({ ownWire: service.wire, salt: 'a fixed salt', ...options })
  return { w, service }
}

async function idsFor(provider: IAiAssistProvider, caller: CapCaller): Promise<readonly string[]> {
  const tested = await provider.testOwnKey({ ...MISTRAL, caller })
  if (tested.status !== 'works') throw new Error(tested.status)
  return tested.models.filter(({ suggested }) => suggested).map(({ id }) => id)
}

/** An account of `caller`'s, with what is suggested ticked. */
async function link({ w }: World, caller: CapCaller, key = GOOD_KEY): Promise<string> {
  const models = [...(await idsFor(w.provider, caller))]
  const added = await w.provider.addOwnAccount({
    service: 'mistral',
    key,
    models,
    usesYourData: false,
    caller,
  })
  if (added.status !== 'saved') throw new Error(added.status)
  return added.accountId
}
const mine = async ({ w }: World, caller: CapCaller) =>
  (await w.provider.getOwnAccounts({ caller })).accounts
const rowsOf = ({ w }: World) => [...(w.world.tables.get(KIND)?.values() ?? [])]
/** Everything the hub wrote down outside the keychain. */
const written = ({ w }: World): string => `${storedText(w.world)}${JSON.stringify(w.logs)}`

describe('linking an account', () => {
  it('finds the models of the key, without the ones that hold no conversation, and saves nothing', async () => {
    const c = await world()
    const tested = await c.w.provider.testOwnKey({ ...MISTRAL, caller: ALICE })
    expect(tested).toMatchObject({
      status: 'works',
      models: [
        { label: 'Mistral Large', images: false, suggested: true },
        { label: 'Mistral Small', images: true, suggested: true },
        { label: 'brand-new', suggested: false },
      ],
    })
    expect(rowsOf(c)).toEqual([])
    expect(c.w.world.keychain.values.size).toBe(0)
  })

  it('keeps the key in the keychain and only a marker in the row, and never gives it back', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    expect([...c.w.world.keychain.values.values()]).toEqual([GOOD_KEY])
    expect(written(c)).not.toContain(GOOD_KEY)
    const [account] = await mine(c, ALICE)
    expect(account).toMatchObject({
      accountId,
      service: 'mistral',
      name: 'Mistral',
      company: 'Mistral AI',
      state: 'works',
      usesYourData: false,
      until: null,
      lastAnswerAt: null,
    })
    expect(account?.models.map(({ picked }) => picked)).toEqual([true, true, false])
    const answers = JSON.stringify([
      account,
      await c.w.provider.getAvailability({ caller: ALICE }),
      await c.w.provider.getOwnAccountsOverview({}),
    ])
    expect(answers).not.toContain(GOOD_KEY)
    expect(answers).not.toContain(GOOD_KEY.slice(-4))
  })

  it('tries the key again when it saves, whatever a test said', async () => {
    const c = await world()
    const models = [...(await idsFor(c.w.provider, ALICE))]
    const answer = await c.w.provider.addOwnAccount({
      service: 'mistral',
      key: BAD_KEY,
      models,
      usesYourData: false,
      caller: ALICE,
    })
    expect(answer).toEqual({ status: 'key-refused' })
    expect(rowsOf(c)).toEqual([])
  })

  it('takes no model the hub did not find for that key', async () => {
    const c = await world()
    const add = (models: string[]) =>
      c.w.provider.addOwnAccount({ ...MISTRAL, models, usesYourData: false, caller: ALICE })
    expect(await add(['m-made-up'])).toEqual({ status: 'gone' })
    expect(await add([])).toMatchObject({ status: 'saved' })
    expect(await add([])).toEqual({ status: 'already-there' })
  })

  it('knows a closed list of services, each at its own address, and follows no redirect', async () => {
    const c = await world()
    expect(
      await c.w.provider.testOwnKey({ service: 'openai-compatible', key: GOOD_KEY, caller: ALICE }),
    ).toEqual({ status: 'gone' })
    expect(c.service.calls).toEqual([])
    await c.w.provider.testOwnKey({ ...MISTRAL, caller: ALICE })
    expect(c.service.calls).toEqual([
      expect.objectContaining({ url: 'https://api.mistral.ai/v1/models', redirect: 'error' }),
    ])
    const { services } = await c.w.provider.getOwnAccounts({ caller: ALICE })
    expect(services.map(({ service }) => service)).toEqual([
      'anthropic',
      'openai',
      'google',
      'mistral',
      'xai',
      'deepseek',
      'openrouter',
      'groq',
    ])
    expect(services.every(({ keysUrl }) => keysUrl.startsWith('https://'))).toBe(true)
  })

  it('asks a service whose list is open to anybody about the key itself', async () => {
    const c = await world()
    c.service.onList = ({ url, key }) =>
      url.endsWith('/models')
        ? lists(['openai/gpt-4o'])
        : { status: 401, body: `no user for ${key ?? ''}` }
    expect(
      await c.w.provider.testOwnKey({ service: 'openrouter', key: BAD_KEY, caller: ALICE }),
    ).toEqual({ status: 'key-refused' })
  })

  it('says that a service did not answer, and nothing about the key', async () => {
    const c = await world()
    for (const answer of [
      null,
      { status: 503, body: 'down' },
      { status: 429, body: 'slow down' },
    ]) {
      c.service.onList = () => answer
      expect(await c.w.provider.testOwnKey({ ...MISTRAL, caller: ALICE })).toEqual({
        status: 'not-reached',
      })
    }
  })

  it('says that the credit is used up, on every way in, and saves nothing', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    c.service.onList = () => ({ status: 402, body: 'insufficient credits' })
    const over = { status: 'quota-over' }
    const { provider } = c.w
    expect(await provider.testOwnKey({ ...MISTRAL, caller: BOB })).toEqual(over)
    const asked = { ...MISTRAL, models: [], usesYourData: false, caller: BOB }
    expect(await provider.addOwnAccount(asked)).toEqual(over)
    const changed = { accountId, key: OTHER_GOOD_KEY, caller: ALICE }
    expect(await provider.changeOwnKey(changed)).toEqual(over)
    expect(rowsOf(c)).toHaveLength(1)
    expect([...c.w.world.keychain.values.values()]).toEqual([GOOD_KEY])
  })

  it('writes nothing while the keychain is locked', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    c.w.world.keychain.setLocked(true)
    const add = await c.w.provider.addOwnAccount({
      ...MISTRAL,
      models: [],
      usesYourData: false,
      caller: BOB,
    })
    expect(add).toEqual({ status: 'locked' })
    expect(
      await c.w.provider.changeOwnKey({ accountId, key: OTHER_GOOD_KEY, caller: ALICE }),
    ).toEqual({ status: 'locked' })
    expect(await c.w.provider.retryOwnAccount({ accountId, caller: ALICE })).toEqual({
      status: 'locked',
    })
    expect(rowsOf(c)).toHaveLength(1)
    expect([...c.w.world.keychain.values.values()]).toEqual([GOOD_KEY])
  })
})

describe('a key that was refused', () => {
  it('stays out of every log line, row and answer, also when the service repeats it', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    const answers: unknown[] = []
    answers.push(await c.w.provider.testOwnKey({ service: 'mistral', key: BAD_KEY, caller: ALICE }))
    answers.push(await c.w.provider.changeOwnKey({ accountId, key: BAD_KEY, caller: ALICE }))
    c.service.onList = ({ key }) => ({ status: 500, body: `boom for ${key ?? ''}` })
    answers.push(await c.w.provider.retryOwnAccount({ accountId, caller: ALICE }))
    expect(answers).toEqual([
      { status: 'key-refused' },
      { status: 'key-refused' },
      { status: 'not-reached' },
    ])
    const seen = `${written(c)}${JSON.stringify(answers)}`
    for (const part of [BAD_KEY, BAD_KEY.slice(-6), GOOD_KEY, 'boom', 'Incorrect']) {
      expect(seen).not.toContain(part)
    }
  })

  it('is kept where no administrator looks: the kind is one of the people themselves', () => {
    expect(isPersonalRecordKind(KIND)).toBe(true)
    expect(isPersonalRecordKind('llm-providers')).toBe(false)
  })

  it('is not repeated by the error of a store that could not write', async () => {
    const c = await world()
    await link(c, BOB)
    const rows = c.w.world.tables.get(KIND)
    if (rows === undefined) throw new Error('no table')
    Object.assign(rows, {
      set: () => {
        throw new Error(`cannot write ${OTHER_GOOD_KEY}`)
      },
    })
    const failed = await c.w.provider
      .addOwnAccount({
        service: 'mistral',
        key: OTHER_GOOD_KEY,
        models: [],
        usesYourData: false,
        caller: ALICE,
      })
      .then(
        () => 'saved',
        (err: unknown) => String(err),
      )
    expect(failed).toContain('could not be saved')
    expect(failed).not.toContain(OTHER_GOOD_KEY)
    expect(JSON.stringify(c.w.logs)).not.toContain(OTHER_GOOD_KEY)
  })

  it('is not repeated by the error of an input that is refused', () => {
    const key = `${'made up key with spaces '}${'x'.repeat(20)}`
    const inputs = [
      AiOwnKeyInputSchema.safeParse({ service: 'mistral', key }),
      AiOwnKeyInputSchema.safeParse({ service: 'mistral', key: 'x'.repeat(401) }),
      AiOwnKeyInputSchema.safeParse({ service: 'mistral', key: `made-up-key\n` }),
      AiOwnKeyInputSchema.safeParse({ service: 'mistral', key: 'made-up-key-1', userId: 'bob' }),
      AiOwnAddInputSchema.safeParse({
        service: 'mistral',
        key: 'made-up-key-1',
        baseUrl: 'http://x',
      }),
    ]
    for (const parsed of inputs) {
      expect(parsed.success).toBe(false)
      const said = `${parsed.error?.message ?? ''}${JSON.stringify(parsed.error?.issues)}`
      expect(said).not.toMatch(/made.up.key|xxxx/)
    }
  })

  it('keeps the old key until a new one has passed', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    await c.w.provider.changeOwnKey({ accountId, key: BAD_KEY, caller: ALICE })
    expect([...c.w.world.keychain.values.values()]).toEqual([GOOD_KEY])
    expect(
      await c.w.provider.changeOwnKey({ accountId, key: OTHER_GOOD_KEY, caller: ALICE }),
    ).toEqual({ status: 'saved' })
    expect([...c.w.world.keychain.values.values()]).toEqual([OTHER_GOOD_KEY])
  })
})

describe('two people', () => {
  it('one who names the account of the other is answered as for one that never was, on every method', async () => {
    const c = await world()
    const bobs = await link(c, BOB)
    const [before] = await mine(c, BOB)
    const picked = before?.models[0]?.id ?? ''
    for (const caller of [ALICE, ADMIN]) {
      const asked = async (accountId: string) => [
        await c.w.provider.changeOwnKey({ accountId, key: GOOD_KEY, caller }),
        await c.w.provider.updateOwnAccount({
          accountId,
          models: [],
          usesYourData: true,
          caller,
        }),
        await c.w.provider.retryOwnAccount({ accountId, caller }),
        await c.w.provider.removeOwnAccount({ accountId, caller }),
      ]
      const calls = c.service.calls.length
      const theirs = await asked(bobs)
      expect(theirs).toEqual(await asked('o-000000000000000000000000000000'))
      expect(theirs).toEqual([
        { status: 'gone' },
        { status: 'gone' },
        { status: 'gone' },
        { status: 'removed' },
      ])
      // Not even asked: a service that is called is a sign, and costs a try.
      expect(c.service.calls).toHaveLength(calls)
      expect(await mine(c, caller)).toEqual([])
      expect(await c.w.provider.setChoice({ ability: 'chat', choice: picked, caller })).toEqual({
        status: 'refused',
        reason: 'model-not-available',
      })
      const read = await c.w.provider.getAvailability({ caller })
      expect(JSON.stringify(read)).not.toContain('"mine"')
    }
    expect(await mine(c, BOB)).toEqual([before])
    expect([...c.w.world.keychain.values.values()]).toEqual([GOOD_KEY])
  })

  it('have different ids for the same service and the same models', async () => {
    const c = await world()
    const [alice, bob] = [await idsFor(c.w.provider, ALICE), await idsFor(c.w.provider, BOB)]
    expect(alice.filter((id) => bob.includes(id))).toEqual([])
    // The ones that were shown are the ones that are saved.
    await link(c, ALICE)
    const [account] = await mine(c, ALICE)
    expect(account?.models.filter((m) => m.picked).map(({ id }) => id)).toEqual(alice)
  })

  it('the store is asked with the owner, not filtered afterwards', async () => {
    const c = await world()
    await link(c, ALICE)
    expect(c.w.world.queriedFields.get(KIND)).toContain('userId')
  })

  it('a token of a person is not the person', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    const { provider } = c.w
    expect(await provider.getOwnAccounts({ caller: TOKEN })).toEqual({
      allowed: false,
      mayUse: false,
      services: [],
      accounts: [],
    })
    expect(await provider.testOwnKey({ ...MISTRAL, caller: TOKEN })).toEqual({
      status: 'not-allowed',
    })
    expect(await provider.updateOwnAccount({ accountId, models: [], caller: TOKEN })).toEqual({
      status: 'gone',
    })
    await provider.removeOwnAccount({ accountId, caller: TOKEN })
    expect(await mine(c, ALICE)).toHaveLength(1)
  })
})

describe('the tries', () => {
  it('are five in ten minutes for a person, whatever they are for, and say how long to wait', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    await c.w.provider.retryOwnAccount({ accountId, caller: ALICE })
    await c.w.provider.changeOwnKey({ accountId, key: BAD_KEY, caller: ALICE })
    c.w.advance(60_000)
    await c.w.provider.testOwnKey({ ...MISTRAL, caller: ALICE })
    const calls = c.service.calls.length
    const over = { status: 'too-many', retryAfterMs: 540_000 }
    expect(await c.w.provider.testOwnKey({ ...MISTRAL, caller: ALICE })).toEqual(over)
    expect(await c.w.provider.retryOwnAccount({ accountId, caller: ALICE })).toEqual(over)
    expect(c.service.calls).toHaveLength(calls)
    expect(await c.w.provider.testOwnKey({ ...MISTRAL, caller: BOB })).toMatchObject({
      status: 'works',
    })
    c.w.advance(540_000)
    expect(await c.w.provider.testOwnKey({ ...MISTRAL, caller: ALICE })).toMatchObject({
      status: 'works',
    })
  })

  it('go one at a time for a person', async () => {
    const c = await world()
    const answers = await Promise.all([
      c.w.provider.testOwnKey({ ...MISTRAL, caller: ALICE }),
      c.w.provider.testOwnKey({ ...MISTRAL, caller: ALICE }),
    ])
    expect(answers.map(({ status }) => status)).toEqual(['works', 'too-many'])
  })

  it('have a bound for the whole hub', async () => {
    const c = await world()
    for (let i = 0; i < 40; i += 1) {
      await c.w.provider.testOwnKey({ ...MISTRAL, caller: { ...ALICE, userId: `p${String(i)}` } })
    }
    expect(await c.w.provider.testOwnKey({ ...MISTRAL, caller: ALICE })).toMatchObject({
      status: 'too-many',
    })
  })
})

describe('the switch of the administrator', () => {
  it('off: nothing is added, tried or offered, the accounts stay, and can be removed', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    await c.w.provider.setOwnAccountsAllowed({ allowed: false })
    const { provider } = c.w
    const calls = c.service.calls.length
    expect(await provider.testOwnKey({ ...MISTRAL, caller: BOB })).toEqual({
      status: 'not-allowed',
    })
    const denied = { status: 'not-allowed' }
    expect(await provider.changeOwnKey({ accountId, key: GOOD_KEY, caller: ALICE })).toEqual(denied)
    expect(await provider.retryOwnAccount({ accountId, caller: ALICE })).toEqual(denied)
    expect(c.service.calls).toHaveLength(calls)
    expect(await provider.getOwnAccounts({ caller: ALICE })).toMatchObject({
      allowed: false,
      services: [],
      accounts: [{ accountId }],
    })
    expect(JSON.stringify(await provider.getAvailability({ caller: ALICE }))).not.toContain(
      '"mine"',
    )
    expect(await provider.removeOwnAccount({ accountId, caller: ALICE })).toEqual({
      status: 'removed',
    })
    expect(c.w.world.keychain.values.size).toBe(0)
  })

  it('off while a key is being tried: it is not saved', async () => {
    const c = await world()
    c.service.onList = async () => {
      await c.w.provider.setOwnAccountsAllowed({ allowed: false })
      return lists(['mistral-small-latest'])
    }
    expect(
      await c.w.provider.addOwnAccount({
        ...MISTRAL,
        models: [],
        usesYourData: false,
        caller: ALICE,
      }),
    ).toEqual({ status: 'not-allowed' })
    expect(rowsOf(c)).toEqual([])
    expect(c.w.world.keychain.values.size).toBe(0)
  })

  it('tells the administrator who uses which service, and nothing else', async () => {
    const c = await world()
    await link(c, BOB)
    await link(c, ALICE)
    expect(await c.w.provider.getOwnAccountsOverview({})).toEqual({
      allowed: true,
      people: [
        { userId: 'alice', name: 'Alice', services: ['mistral'] },
        { userId: 'bob', name: 'Bob', services: ['mistral'] },
      ],
    })
  })
})

describe('removing an account', () => {
  it('takes the key, the row and the choice of its model, and may be repeated', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    const [account] = await mine(c, ALICE)
    const choice = account?.models[0]?.id ?? ''
    await c.w.provider.setChoice({ ability: 'chat', choice, caller: ALICE })
    c.service.onList = () => null
    const remove = () => c.w.provider.removeOwnAccount({ accountId, caller: ALICE })
    expect(await remove()).toEqual({ status: 'removed' })
    expect(await remove()).toEqual({ status: 'removed' })
    expect(c.w.world.keychain.values.size).toBe(0)
    expect(rowsOf(c)).toEqual([])
    expect(await c.w.provider.getChoices({ caller: ALICE })).toMatchObject({
      chat: 'auto',
      notAvailable: [],
    })
  })

  it('that could not delete the key keeps the row, so that a repeat finishes it', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    const real = c.w.world.keychain.access.delete
    Object.assign(c.w.world.keychain.access, {
      delete: () => Promise.reject(new Error('the keychain is busy')),
    })
    await expect(c.w.provider.removeOwnAccount({ accountId, caller: ALICE })).rejects.toThrow()
    expect(rowsOf(c)).toHaveLength(1)
    Object.assign(c.w.world.keychain.access, { delete: real })
    await c.w.provider.removeOwnAccount({ accountId, caller: ALICE })
    expect(c.w.world.keychain.values.size).toBe(0)
    expect(rowsOf(c)).toEqual([])
  })
})

describe('a person who may not use the assistant any more', () => {
  const NO_FEATURE: CapCaller = { userId: 'alice', isAdmin: false, features: [] }

  it('sees which accounts they have and removes them, and does nothing else with them', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    const { provider } = c.w
    const calls = c.service.calls.length
    expect(await provider.getOwnAccounts({ caller: ALICE })).toMatchObject({ mayUse: true })
    expect(await provider.getOwnAccounts({ caller: NO_FEATURE })).toMatchObject({
      allowed: false,
      mayUse: false,
      services: [],
      accounts: [{ accountId }],
    })
    expect(await provider.testOwnKey({ ...MISTRAL, caller: NO_FEATURE })).toEqual({
      status: 'not-allowed',
    })
    expect(await provider.updateOwnAccount({ accountId, models: [], caller: NO_FEATURE })).toEqual({
      status: 'gone',
    })
    expect(await provider.retryOwnAccount({ accountId, caller: NO_FEATURE })).toEqual({
      status: 'not-allowed',
    })
    expect(c.service.calls).toHaveLength(calls)
    expect(await provider.removeOwnAccount({ accountId, caller: NO_FEATURE })).toEqual({
      status: 'removed',
    })
    expect(rowsOf(c)).toEqual([])
    expect(c.w.world.keychain.values.size).toBe(0)
  })

  it('is somebody who signed in: no token, device or link of theirs sees or removes one', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    const others: readonly CapCaller[] = [
      { userId: 'alice', isAdmin: false },
      { ...NO_FEATURE, viaToken: true },
      { ...NO_FEATURE, deviceBinding: 7 },
      { ...NO_FEATURE, shareView: true },
      { userId: 'alice', isAdmin: true },
    ]
    for (const caller of others) {
      expect((await c.w.provider.getOwnAccounts({ caller })).accounts).toEqual([])
      await c.w.provider.removeOwnAccount({ accountId, caller })
    }
    expect(await mine(c, ALICE)).toHaveLength(1)
  })
})

describe('a person the hub no longer has', () => {
  it('leaves no key, row or choice behind, and nobody else loses theirs', async () => {
    let people = EVERYBODY
    const c = await world({ people: async () => people })
    await link(c, ALICE)
    await link(c, BOB)
    await c.w.provider.setOwnFirst({ ownFirst: false, caller: ALICE })
    await c.w.provider.setOwnFirst({ ownFirst: false, caller: BOB })
    people = EVERYBODY.filter(({ id }) => id !== 'alice')
    expect(await c.w.provider.removeUser({ userId: 'alice' })).toEqual({ removed: 1 })
    expect(await c.w.provider.removeUser({ userId: 'alice' })).toEqual({ removed: 0 })
    expect(rowsOf(c).map(({ data }) => data['userId'])).toEqual(['bob'])
    expect(c.w.world.keychain.values.size).toBe(1)
    expect([...(c.w.world.tables.get('assist-choices')?.keys() ?? [])]).toEqual(['bob'])
  })

  it('a key without its row goes too', async () => {
    let people = EVERYBODY
    const c = await world({ people: async () => people })
    const accountId = await link(c, ALICE)
    // A hub that stopped between the two writes of a save.
    const table = c.w.world.tables.get(KIND)
    if (table instanceof Map) table.delete(accountId)
    people = []
    await c.w.provider.removeUser({ userId: 'alice' })
    expect(c.w.world.keychain.values.size).toBe(0)
  })

  it('is refused for one who is still there, and while nobody can say', async () => {
    let known = true
    const c = await world({
      people: async () => {
        if (!known) throw new Error('not read')
        return EVERYBODY
      },
    })
    await link(c, ALICE)
    await expect(c.w.provider.removeUser({ userId: 'alice' })).rejects.toThrow('still exists')
    known = false
    await expect(c.w.provider.removeUser({ userId: 'alice' })).rejects.toThrow('not read')
    expect(rowsOf(c)).toHaveLength(1)
  })

  it('a save of theirs that was under way does not land', async () => {
    let people = EVERYBODY
    const c = await world({ people: async () => people })
    c.service.onList = async () => {
      people = []
      await c.w.provider.removeUser({ userId: 'alice' })
      return lists(['mistral-small-latest'])
    }
    const added = await c.w.provider.addOwnAccount({
      ...MISTRAL,
      models: [],
      usesYourData: false,
      caller: ALICE,
    })
    expect(added).toEqual({ status: 'gone' })
    expect(rowsOf(c)).toEqual([])
    expect(c.w.world.keychain.values.size).toBe(0)
  })
})

describe('trying again', () => {
  it('a new model of the service is listed and not ticked; one that is gone is dropped', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    c.service.onList = () => lists(['mistral-small-latest', 'newer'])
    expect(await c.w.provider.retryOwnAccount({ accountId, caller: ALICE })).toEqual({
      status: 'asked',
      state: 'works',
      until: null,
    })
    const [account] = await mine(c, ALICE)
    expect(account?.models.map(({ label, picked }) => [label, picked])).toEqual([
      ['Mistral Small', true],
      ['newer', false],
    ])
  })

  it('a key that was refused is remembered, over a restart, until it works again', async () => {
    const c = await world()
    const accountId = await link(c, ALICE)
    c.service.onList = ({ key }) => ({ status: 401, body: `bad ${key ?? ''}` })
    expect(await c.w.provider.retryOwnAccount({ accountId, caller: ALICE })).toMatchObject({
      status: 'asked',
      state: 'key-refused',
    })
    const again = c.w.restart()
    expect((await again.provider.getOwnAccounts({ caller: ALICE })).accounts).toMatchObject([
      { state: 'key-refused' },
    ])
    expect(JSON.stringify(await again.provider.getAvailability({ caller: ALICE }))).not.toContain(
      '"mine"',
    )
  })
})
