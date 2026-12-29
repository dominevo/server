/**
 * A conversation on a person's own account (planning#1699): when it is used, what stops it, and who
 * can never use it. Over the real route, runner and client, with a fake service behind.
 */
import type { AiAssistChat, CapCaller } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { ownProfileIdOf } from '../own/own-ids.js'
import { RETRY_QUOTA_AFTER_MS } from '../own/quota-end.js'
import { AI_ASSIST_CONSUMER } from '../provider.js'
import {
  ALICE,
  type AssistWorldOptions,
  BOB,
  CLOUD_PROFILE,
  EVERYBODY,
  LOCAL_PROFILE,
  requestId,
  storedText,
  T0,
} from './support/assist-world.js'
import {
  adminHeaders,
  type ChatWorld,
  linesOf,
  makeChatWorld,
  markOf,
  personHeaders,
  says,
  tokenHeaders,
} from './support/chat-world.js'
import {
  type FakeService,
  GOOD_KEY,
  lists,
  makeFakeService,
  OTHER_GOOD_KEY,
  saysText,
} from './support/fake-service.js'
import { homePort } from './support/home-port.js'
import { SEES } from './support/profile.js'

interface World extends ChatWorld {
  readonly service: FakeService
}
const open: ChatWorld[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()))
})
async function world(options: AssistWorldOptions = {}): Promise<World> {
  const service = makeFakeService()
  const c = await makeChatWorld({
    stream: says(['From the house.']),
    ownWire: service.wire,
    ...options,
  })
  open.push(c)
  return { ...c, service }
}

async function link(
  { w }: World,
  { caller = ALICE, service = 'mistral', key = GOOD_KEY, usesYourData = false } = {},
): Promise<string> {
  const tested = await w.provider.testOwnKey({ service, key, caller })
  if (tested.status !== 'works') throw new Error(tested.status)
  const models = tested.models.filter(({ suggested }) => suggested).map(({ id }) => id)
  const added = await w.provider.addOwnAccount({ service, key, models, usesYourData, caller })
  if (added.status !== 'saved') throw new Error(added.status)
  return added.accountId
}
async function offerOf({ w }: World, caller: CapCaller = ALICE): Promise<AiAssistChat> {
  const read = await w.provider.getAvailability({ caller })
  if (read.state !== 'available' || read.chat === undefined) throw new Error('no chat offered')
  return read.chat
}
const ownIds = async (c: World, caller: CapCaller = ALICE): Promise<string[]> =>
  ((await offerOf(c, caller)).models ?? []).flatMap(({ id, owner }) =>
    owner === 'mine' ? [id] : [],
  )
const ask = async (c: World, over: Record<string, unknown> = {}) => ({
  requestId: requestId(),
  turns: [{ role: 'person', text: 'Hello' }],
  languages: ['en'],
  accepted: (await offerOf(c)).text.map(markOf),
  ...over,
})
const last = async (c: World, request: unknown, headers = personHeaders('alice')) =>
  (await linesOf(await c.post({ request, headers }))).at(-1)
const mine = async ({ w }: World) => (await w.provider.getOwnAccounts({ caller: ALICE })).accounts
const passedOver = async ({ w }: World) => {
  const { chatQuestionKey } = await import('../assist/question-key.js')
  const looks = await w.provider.getChatLooks({ question: chatQuestionKey('Hello'), caller: ALICE })
  return looks?.ownPassedOver
}

describe('who answers', () => {
  it('Automatic asks the person’s own account first, with its key and at its address only', async () => {
    const c = await world()
    await link(c)
    expect(await last(c, await ask(c))).toMatchObject({
      type: 'done',
      reach: 'hub-cloud',
      model: { label: 'Mistral Large' },
    })
    expect(c.service.chats()).toEqual([
      expect.objectContaining({
        url: 'https://api.mistral.ai/v1/chat/completions',
        key: GOOD_KEY,
        redirect: 'error',
      }),
    ])
    expect(c.w.streams).toEqual([])
    expect(await mine(c)).toMatchObject([{ state: 'works', lastAnswerAt: T0 }])
    expect(await passedOver(c)).toBeUndefined()
  })

  it('is offered under one destination, whichever of its models is ticked', async () => {
    const c = await world()
    await link(c, { usesYourData: true })
    const { text, models } = await offerOf(c)
    expect(text).toMatchObject([
      { owner: 'mine', provider: 'Mistral', usesYourData: true, reach: 'hub-cloud' },
      { owner: 'house' },
    ])
    expect(models?.map(({ owner }) => owner)).toEqual(['mine', 'mine', 'house'])
  })

  it('needs the person’s yes, as any service online', async () => {
    const c = await world()
    await link(c)
    expect(await last(c, await ask(c, { accepted: [] }))).toMatchObject({
      failure: 'consent-needed',
      for: 'text',
      destinations: [{ owner: 'mine', isNew: true }, { owner: 'house' }],
    })
    expect(c.service.chats()).toEqual([])
  })

  it('with their accounts not first, the house answers, and one of theirs only when picked', async () => {
    const c = await world()
    await link(c)
    const [id] = await ownIds(c)
    const accepted = (await offerOf(c)).text.map(markOf)
    await c.w.provider.setOwnFirst({ ownFirst: false, caller: ALICE })
    expect(await last(c, await ask(c))).toMatchObject({ reach: 'hub-local' })
    expect(c.service.chats()).toEqual([])
    expect(await last(c, await ask(c, { model: id, accepted }))).toMatchObject({
      model: { label: 'Mistral Large' },
    })
  })

  it('a hub without a model of its own still has a conversation for them, and for nobody else', async () => {
    const c = await world({ profile: null })
    await link(c)
    expect(await last(c, await ask(c))).toMatchObject({ type: 'done' })
    expect(await c.w.provider.getAvailability({ caller: BOB })).toEqual({
      state: 'unavailable',
      reason: 'hub-not-configured',
    })
  })

  it('never looks at a photo for a model of the house, and does when it was picked', async () => {
    const c = await world({ profile: { ...LOCAL_PROFILE, abilities: SEES } })
    await link(c)
    const photo = { a: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) }
    const turns = [{ role: 'person', text: 'Look', images: ['a'] }]
    const { text, images } = await offerOf(c)
    expect(images).toMatchObject({ owner: 'house' })
    const yes = text.map(markOf)
    const post = async (over: Record<string, unknown>) =>
      (
        await linesOf(
          await c.post({
            request: await ask(c, { turns, acceptedImages: yes, ...over }),
            images: photo,
          }),
        )
      ).at(-1)
    expect(await post({})).toMatchObject({ reach: 'hub-local' })
    expect(c.service.chats()).toEqual([])
    const sees = (await offerOf(c)).models?.find((m) => m.owner === 'mine' && m.images !== null)
    expect(await post({ model: sees?.id })).toMatchObject({ model: { label: 'Mistral Small' } })
  })
})

describe('an administrator', () => {
  const ROOT: CapCaller = { userId: 'root', isAdmin: true, interactive: true }

  it('signed in, is answered by their own account, by itself and when picked', async () => {
    const c = await world()
    await link(c, { caller: ROOT })
    const accepted = (await offerOf(c, ROOT)).text.map(markOf)
    const [id] = await ownIds(c, ROOT)
    for (const over of [{ accepted }, { accepted, model: id }]) {
      expect(await last(c, await ask(c, over), adminHeaders('root'))).toMatchObject({
        type: 'done',
        model: { label: 'Mistral Large' },
      })
    }
    expect(c.service.chats()).toHaveLength(2)
    expect(c.w.streams).toEqual([])
  })

  it('a token of theirs is answered by the house, and never by the account', async () => {
    const c = await world()
    await link(c, { caller: ROOT })
    const accepted = (await offerOf(c, ROOT)).text.map(markOf)
    const [id] = await ownIds(c, ROOT)
    const token = adminHeaders('root', 'token')
    expect(await last(c, await ask(c, { accepted }), token)).toMatchObject({ reach: 'hub-local' })
    expect(await last(c, await ask(c, { accepted, model: id }), token)).toMatchObject({
      failure: 'unavailable',
    })
    expect(c.service.chats()).toEqual([])
  })
})

describe('only its person', () => {
  it('somebody else who names the model gets no answer from it', async () => {
    const c = await world()
    await link(c, { caller: BOB })
    const [id] = await ownIds(c, BOB)
    const { text } = await offerOf(c, BOB)
    const request = await ask(c, { model: id, accepted: text.map(markOf) })
    expect(await last(c, request)).toMatchObject({
      failure: 'unavailable',
      reason: 'model-not-available',
    })
    const asToken = { ...request, requestId: requestId() }
    expect(await last(c, asToken, tokenHeaders('bob'))).toMatchObject({ failure: 'unavailable' })
    expect(c.service.chats()).toEqual([])
  })

  it('what is not a conversation is answered by the house alone', async () => {
    const c = await world()
    await link(c)
    const base = { requestId: requestId(), acceptedReach: 'hub-cloud' as const, caller: ALICE }
    await c.w.provider.generate({ ...base, prompt: 'Hello', languages: ['en'] })
    await c.w.provider.translate({
      ...base,
      requestId: requestId(),
      texts: ['Hello'],
      from: 'en',
      to: 'it',
    })
    expect(c.w.calls.length).toBeGreaterThanOrEqual(2)
    expect(c.w.calls.every(({ profile }) => profile.id === 'p')).toBe(true)
    expect(c.service.chats()).toEqual([])
  })

  it('no path of the house runs a profile of theirs, and a runner without their caller gets nothing', async () => {
    const c = await world()
    const accountId = await link(c)
    // Nothing of an administrator's names it: neither its list of models nor its policy.
    expect(JSON.stringify(await c.w.provider.getPolicy({}))).not.toContain(accountId)
    const house = await c.w.llm
      .generate({
        consumer: AI_ASSIST_CONSUMER,
        prompt: 'Hello',
        profileId: ownProfileIdOf(accountId),
      })
      .catch(() => ({ ok: false }))
    expect(house).toMatchObject({ ok: false })
    expect(c.service.chats()).toEqual([])
  })
})

describe('an account that does not answer', () => {
  it('whose key is refused: the next one answers, the person is told, and no word of the service is', async () => {
    const c = await world()
    await link(c)
    c.service.onChat = ({ key }) => ({ status: 401, body: `Incorrect API key: ${key ?? ''}` })
    expect(await last(c, await ask(c))).toMatchObject({ type: 'done', reach: 'hub-local' })
    expect(await passedOver(c)).toEqual([{ name: 'Mistral', reason: 'key-refused' }])
    expect(await mine(c)).toMatchObject([{ state: 'key-refused', since: T0, until: null }])
    const seen = `${storedText(c.w.world)}${JSON.stringify(c.w.logs)}`
    expect(seen).not.toContain(GOOD_KEY)
    expect(seen).not.toContain('Incorrect')
    // Its other model is not asked with the same key.
    expect(c.service.chats()).toHaveLength(1)
  })

  it('whose quota is over rests until the service said, and is asked again then', async () => {
    const c = await world()
    await link(c)
    c.service.onChat = () => ({
      status: 429,
      headers: { 'retry-after': '3600' },
      body: '{"error":{"code":"insufficient_quota"}}',
    })
    const until = T0 + 3_600_000
    expect(await last(c, await ask(c))).toMatchObject({ reach: 'hub-local' })
    expect(await passedOver(c)).toEqual([{ name: 'Mistral', reason: 'quota-over' }])
    expect(await mine(c)).toMatchObject([{ state: 'quota-over', until }])
    expect((await offerOf(c)).text[0]).toMatchObject({ resting: true, restingUntil: until })
    const [id] = await ownIds(c)
    expect(await last(c, await ask(c, { model: id }))).toMatchObject({
      failure: 'unavailable',
      reason: 'model-not-available',
    })
    expect(c.service.chats()).toHaveLength(1)
    c.service.onChat = () => saysText('Back.')
    c.w.advance(3_600_001)
    expect(await mine(c)).toMatchObject([{ state: 'unknown', until: null }])
    expect(await last(c, await ask(c))).toMatchObject({ reach: 'hub-cloud' })
    expect(await mine(c)).toMatchObject([{ state: 'works' }])
  })

  it('whose quota is over with no word on its end is told so for as long as it rests', async () => {
    const c = await world()
    await link(c)
    c.service.onChat = () => ({ status: 402, body: 'insufficient credits' })
    await last(c, await ask(c))
    c.w.advance(RETRY_QUOTA_AFTER_MS - 1)
    expect(await mine(c)).toMatchObject([{ state: 'quota-over', until: null }])
    expect((await offerOf(c)).text[0]).toMatchObject({ resting: true, restingUntil: null })
    c.w.advance(1)
    expect(await mine(c)).toMatchObject([{ state: 'unknown', until: null }])
    expect((await offerOf(c)).text[0]).toMatchObject({ resting: false })
  })

  it('that is not reached, or too busy for a minute, keeps its state', async () => {
    const c = await world()
    await link(c)
    for (const answer of [
      null,
      { status: 503, body: 'api key' },
      { status: 429, body: 'per minute' },
    ]) {
      c.service.onChat = () => answer
      expect(await last(c, await ask(c))).toMatchObject({ reach: 'hub-local' })
      expect(await passedOver(c)).toEqual([{ name: 'Mistral', reason: 'no-answer' }])
      expect(await mine(c)).toMatchObject([{ state: 'works' }])
    }
  })

  it('an answer about an older key says nothing about the new one', async () => {
    const c = await world()
    const accountId = await link(c)
    c.service.onChat = async () => {
      await c.w.provider.changeOwnKey({ accountId, key: OTHER_GOOD_KEY, caller: ALICE })
      return { status: 401, body: 'the old key' }
    }
    await last(c, await ask(c))
    expect(await mine(c)).toMatchObject([{ state: 'works' }])
  })

  it('an answer that ends after the account was removed does not bring it back', async () => {
    const c = await world()
    const accountId = await link(c)
    c.service.onChat = async () => {
      await c.w.provider.removeOwnAccount({ accountId, caller: ALICE })
      return { status: 401, body: 'gone' }
    }
    await last(c, await ask(c))
    expect(await mine(c)).toEqual([])
    expect(c.w.world.keychain.values.size).toBe(0)
  })
})

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !done(); i += 1) await new Promise((r) => setTimeout(r, 5))
  if (!done()) throw new Error('it did not happen')
}

describe('during a run', () => {
  const stops: readonly [string, (c: World, accountId: string) => Promise<unknown>][] = [
    ['the switch goes off', (c) => c.w.provider.setOwnAccountsAllowed({ allowed: false })],
    [
      'the account is removed',
      (c, accountId) => c.w.provider.removeOwnAccount({ accountId, caller: ALICE }),
    ],
  ]
  it.each(stops)('%s: it stops, and is not said to be the person’s doing', async (_why, stop) => {
    const c = await world()
    const accountId = await link(c)
    c.service.onChat = () => ({ holds: 'Half an ans' })
    const request = await ask(c)
    const answered = last(c, request)
    await until(() => c.service.chats().length === 1)
    await stop(c, accountId)
    expect(await answered).toMatchObject({ failure: 'unavailable', reason: 'model-not-available' })
    expect(c.service.chats()).toHaveLength(1)
  })

  it('the person is removed: it stops', async () => {
    let people = EVERYBODY
    const c = await world({ people: async () => people })
    await link(c)
    c.service.onChat = () => ({ holds: 'Half an ans' })
    const answered = last(c, await ask(c))
    await until(() => c.service.chats().length === 1)
    people = []
    await c.w.provider.removeUser({ userId: 'alice' })
    expect(await answered).toMatchObject({ failure: 'unavailable' })
  })

  /** A chat of Alice's that begins while the keychain is deleting, and has the key by then. */
  const beginsInsideDelete = async (c: World): Promise<{ answered: Promise<unknown> }> => {
    const request = await ask(c)
    const begun: { answered: Promise<unknown> } = { answered: Promise.resolve('never begun') }
    const real = c.w.world.keychain.access.delete
    let first = true
    Object.assign(c.w.world.keychain.access, {
      delete: async (refs: readonly string[]) => {
        if (first) {
          first = false
          begun.answered = last(c, request)
          await until(() => c.service.chats().length === 1)
        }
        return real(refs)
      },
    })
    return begun
  }
  const stopped = async (answered: Promise<unknown>): Promise<unknown> =>
    Promise.race([answered, new Promise((r) => setTimeout(() => r('still going'), 1_000))])

  it('one that begins while the account is being removed stops with it', async () => {
    const c = await world()
    const accountId = await link(c)
    c.service.onChat = () => ({ holds: 'Half an ans' })
    const begun = await beginsInsideDelete(c)
    await c.w.provider.removeOwnAccount({ accountId, caller: ALICE })
    expect(await stopped(begun.answered)).toMatchObject({ failure: 'unavailable' })
    expect(c.w.world.keychain.values.size).toBe(0)
  })

  it('one that begins while its person is being removed stops with them', async () => {
    let people = EVERYBODY
    const c = await world({ people: async () => people })
    await link(c)
    c.service.onChat = () => ({ holds: 'Half an ans' })
    const begun = await beginsInsideDelete(c)
    people = []
    await c.w.provider.removeUser({ userId: 'alice' })
    expect(await stopped(begun.answered)).toMatchObject({ failure: 'unavailable' })
    expect(c.w.world.keychain.values.size).toBe(0)
  })

  it('who is calling is asked again when the account is, whatever the list was made for', async () => {
    const c = await world()
    await link(c)
    const request = await ask(c)
    const caller = { ...ALICE }
    const result = await c.w.runner.chat({
      caller,
      ticket: null,
      request: { ...request, turns: [{ role: 'person', text: 'Hello' }] },
      pictures: new Map(),
      signal: new AbortController().signal,
      sink: {
        // After the models of the run were read, before one is called.
        started: () => void Object.assign(caller, { viaToken: true }),
        writing: () => undefined,
        text: async () => undefined,
      },
    })
    expect(result.status).not.toBe('done')
    expect(c.service.chats()).toEqual([])
  })

  it('a run of the house goes on when the switch goes off', async () => {
    const c = await world({ profile: { ...CLOUD_PROFILE }, online: true })
    await c.w.provider.setOwnAccountsAllowed({ allowed: false })
    expect(await last(c, await ask(c))).toMatchObject({ type: 'done', reach: 'hub-cloud' })
  })

  it('the switch is read again right before a call, whatever the list said', async () => {
    const c = await world()
    await link(c)
    const request = await ask(c)
    // The switch goes off without a word to the runner: only the check at use can see it.
    const kind = c.w.world.tables.get('own-accounts-switch')
    const real = c.w.world.keychain.access.resolve
    Object.assign(c.w.world.keychain.access, {
      resolve: async (refs: readonly string[]) => {
        c.w.world.seed('own-accounts-switch', { id: 'hub', data: { allowed: false } })
        return real(refs)
      },
    })
    expect(kind).toBeDefined()
    expect(await last(c, request)).toMatchObject({ reach: 'hub-local' })
    expect(c.service.chats()).toEqual([])
  })

  it('a keychain that is locked: the account does not answer', async () => {
    const c = await world()
    await link(c)
    c.w.world.keychain.setLocked(true)
    expect(await last(c, await ask(c))).toMatchObject({ reach: 'hub-local' })
    expect(c.service.chats()).toEqual([])
    expect(await mine(c)).toMatchObject([{ state: 'works' }])
  })
})

describe('what is counted', () => {
  it('the runs of a minute are, the tokens of a day are not, and the administrator is told nothing', async () => {
    const c = await world({
      profile: CLOUD_PROFILE,
      online: true,
      policy: { runsPerMinute: 2, dailyTokensPerPerson: 1000 },
    })
    await link(c)
    // Their day with the house is over.
    await c.w.usage.record({
      ts: T0,
      consumer: AI_ASSIST_CONSUMER,
      inputTokens: 5000,
      outputTokens: 0,
      latencyMs: 1,
      ok: true,
      imageCount: 0,
      userId: 'alice',
      reach: 'hub-cloud',
    })
    for (let i = 0; i < 2; i += 1) {
      expect(await last(c, await ask(c))).toMatchObject({
        type: 'done',
        model: { label: 'Mistral Large' },
      })
    }
    expect(await last(c, await ask(c))).toMatchObject({
      failure: 'limit-reached',
      limit: 'runs-per-minute',
    })
    expect(await c.w.provider.getPeopleUsage({})).toMatchObject([{ calls: 1, inputTokens: 5000 }])
  })
})

describe('the choices and the yes of the home', () => {
  it('names a chosen model of theirs as not available while it cannot be used', async () => {
    const c = await world()
    const accountId = await link(c)
    const [choice = ''] = await ownIds(c)
    expect(await c.w.provider.setChoice({ ability: 'chat', choice, caller: ALICE })).toEqual({
      status: 'saved',
    })
    const read = async () => (await c.w.provider.getChoices({ caller: ALICE })).notAvailable
    expect(await read()).toEqual([])
    await c.w.provider.setOwnAccountsAllowed({ allowed: false })
    expect(await read()).toEqual(['chat'])
    await c.w.provider.setOwnAccountsAllowed({ allowed: true })
    c.service.onList = () => ({ status: 401, body: 'no' })
    await c.w.provider.retryOwnAccount({ accountId, caller: ALICE })
    expect(await read()).toEqual(['chat'])
    c.service.onList = () => lists(['mistral-large-latest'])
    await c.w.provider.retryOwnAccount({ accountId, caller: ALICE })
    expect(await read()).toEqual([])
  })

  it('saying that the service uses what it is sent takes back a yes given without it', async () => {
    const c = await world({ home: homePort() })
    const accountId = await link(c)
    const { text } = await offerOf(c)
    const [own] = text
    if (own === undefined) throw new Error('no destination')
    const { destinationId } = own
    await c.w.provider.answerHomeConsent({
      destinations: [markOf(own)],
      answer: 'allow',
      caller: ALICE,
    })
    const allowed = async () =>
      (await c.w.provider.getHomeConsent({ destinationId, caller: ALICE }))?.allowed
    expect(await allowed()).toBe(true)
    const mark = (usesYourData: boolean) =>
      c.w.provider.updateOwnAccount({ accountId, usesYourData, caller: ALICE })
    await mark(true)
    expect(await allowed()).toBe(false)
    // Turned off again: the yes was taken back, not hidden.
    await mark(false)
    expect(await allowed()).toBe(false)
  })
})
