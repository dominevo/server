/**
 * Which model answers a conversation (planning#1665): the Automatic list, the one a person named,
 * the one that looks at pictures. Over the real route, with only the transport scripted.
 */
import type { AiAssistChat } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import type { AccountState, AccountStates } from '../assist/served.js'
import type { OpenStreamOutcome } from '../stream/model-stream.js'
import {
  ALICE,
  type AssistWorldOptions,
  CLOUD_PROFILE,
  LOCAL_PROFILE,
  requestId,
  T0,
} from './support/assist-world.js'
import {
  type ChatWorld,
  linesOf,
  makeChatWorld,
  markOf,
  says,
  yesTo,
} from './support/chat-world.js'
import { SEES } from './support/profile.js'

const open: ChatWorld[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()))
})
async function world(options: AssistWorldOptions = {}): Promise<ChatWorld> {
  const c = await makeChatWorld({ stream: says(['Hello.']), ...options })
  open.push(c)
  return c
}

const SECOND = { id: 'q', name: 'Second', baseUrl: 'https://second.example.com/v1' }
const PLAIN: AccountState = {
  usesYourData: false,
  resting: false,
  restingUntil: null,
  quotaMissing: false,
}
const accountsThat = (of: AccountStates['of']): AccountStates => ({
  of,
  quotaMissing: async () => false,
})
const HOME_SECOND = { id: 'h', name: 'At home', baseUrl: 'http://box.lan:11434/v1' }
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
const ask = (over: Record<string, unknown> = {}) => ({
  requestId: requestId(),
  turns: [{ role: 'person', text: 'Hello' }],
  languages: ['en'],
  ...over,
})
const LOOK = { turns: [{ role: 'person', text: 'Look', images: ['a'] }] }
const last = async (c: ChatWorld, request: unknown, images?: Record<string, Uint8Array>) =>
  (await linesOf(await c.post({ request, ...(images === undefined ? {} : { images }) }))).at(-1)
async function offerOf(c: ChatWorld): Promise<AiAssistChat> {
  const read = await c.w.provider.getAvailability({ caller: ALICE })
  if (read.state !== 'available' || read.chat === undefined) throw new Error('no chat offered')
  return read.chat
}
const idOf = async (c: ChatWorld, label: string): Promise<string> => {
  const model = (await offerOf(c)).models?.find((one) => one.label === label)
  if (model === undefined) throw new Error(`no model ${label}`)
  return model.id
}
const asked = (c: ChatWorld): readonly string[] => c.w.streams.map(({ profile }) => profile.id)
const turnedAway: OpenStreamOutcome = { kind: 'provider-error', code: 'rate-limited', message: 'x' }
const gone: OpenStreamOutcome = { kind: 'provider-error', code: 'unavailable', message: 'x' }

describe('Automatic', () => {
  it('a request without a model is Automatic: the first of the list answers, and is named', async () => {
    const c = await world({ more: [HOME_SECOND] })
    expect(await last(c, ask())).toMatchObject({
      type: 'done',
      reach: 'hub-local',
      model: { id: await idOf(c, 'test profile'), label: 'test profile' },
    })
    expect(asked(c)).toEqual(['p'])
  })

  it('one that takes no more requests leaves the question to the next, with a row for each', async () => {
    const c = await world({
      more: [HOME_SECOND],
      stream: (r, o) => (r.profile.id === 'p' ? turnedAway : says(['Hi.'])(r, o)),
    })
    expect(await last(c, ask())).toMatchObject({ type: 'done', model: { label: 'At home' } })
    expect(asked(c)).toEqual(['p', 'h'])
    const rows = [...(c.w.world.tables.get('usage')?.values() ?? [])].map(({ data }) => data)
    expect(rows).toMatchObject([
      { profileId: 'p', ok: false, errorCode: 'rate-limited', outputTokens: 0 },
      { profileId: 'h', ok: true },
    ])
  })

  it('a machine of the house that is off does too; a service online that is down is told', async () => {
    const off = await world({
      more: [HOME_SECOND],
      stream: (r, o) => (r.profile.id === 'p' ? gone : says(['Hi.'])(r, o)),
    })
    expect(await last(off, ask())).toMatchObject({ type: 'done', model: { label: 'At home' } })
    const down = await world({
      profile: CLOUD_PROFILE,
      online: true,
      more: [HOME_SECOND],
      stream: () => gone,
    })
    expect(await last(down, ask({ accepted: await yesTo(down) }))).toMatchObject({
      failure: 'error',
    })
    expect(asked(down)).toEqual(['p'])
  })

  it('goes nowhere else after the first word', async () => {
    const c = await world({
      more: [HOME_SECOND],
      stream: () => ({
        kind: 'open',
        chunks: (async function* () {
          yield { kind: 'token' as const, text: 'Half' }
          yield { kind: 'failed' as const, code: 'rate-limited' as const, message: 'x' }
        })(),
      }),
    })
    expect(await last(c, ask())).toMatchObject({ type: 'error' })
    expect(asked(c)).toEqual(['p'])
  })

  it('stops at one online that is new to the person, rather than answer from elsewhere', async () => {
    const c = await world({
      online: true,
      more: [SECOND, HOME_SECOND],
      stream: (r, o) => (r.profile.id === 'p' ? turnedAway : says(['Hi.'])(r, o)),
    })
    expect(await last(c, ask())).toMatchObject({
      failure: 'consent-needed',
      for: 'text',
      destinations: [{ isNew: false }, { isNew: true }, { isNew: false }],
    })
    expect(asked(c)).toEqual(['p'])
    expect(await last(c, ask({ accepted: await yesTo(c) }))).toMatchObject({
      type: 'done',
      model: { label: 'Second' },
    })
  })

  it('asks again when an administrator says that the provider may use what it is sent', async () => {
    const c = await world({ profile: CLOUD_PROFILE, online: true })
    const accepted = await yesTo(c)
    expect(await last(c, ask({ accepted }))).toMatchObject({ type: 'done' })
    const [stored] = await c.w.llm.listProviders({})
    if (stored === undefined) throw new Error('no provider')
    const { addonId, id, name, providerType, providerConfig } = stored
    await c.w.llm.saveProvider({
      addonId,
      id,
      name,
      providerType,
      providerConfig,
      usesYourData: true,
    })
    expect(await last(c, ask({ accepted }))).toMatchObject({
      failure: 'consent-needed',
      for: 'text',
      destinations: [{ usesYourData: true, isNew: true }],
    })
    expect(asked(c)).toEqual(['p'])
    expect(await last(c, ask({ accepted: await yesTo(c) }))).toMatchObject({ type: 'done' })
  })

  it('an account that rests is passed over, and the offer says it does', async () => {
    const resting: AccountState = { ...PLAIN, resting: true, restingUntil: T0 + 60_000 }
    const c = await world({
      profile: CLOUD_PROFILE,
      online: true,
      more: [SECOND],
      accounts: accountsThat(async ({ id }) => (id === 'p' ? resting : PLAIN)),
    })
    expect((await offerOf(c)).text).toMatchObject([
      { resting: true, restingUntil: T0 + 60_000 },
      { resting: false, restingUntil: null },
    ])
    expect(await last(c, ask({ accepted: await yesTo(c) }))).toMatchObject({
      model: { label: 'Second' },
    })
    expect(asked(c)).toEqual(['q'])
  })

  it('an account that cannot be read is unknown, not available', async () => {
    const c = await world({
      accounts: accountsThat(async () => {
        throw new Error('store is closed')
      }),
    })
    expect(await c.w.provider.getAvailability({ caller: ALICE })).toEqual({ state: 'unknown' })
    expect(await last(c, ask())).toMatchObject({ failure: 'error' })
    expect(asked(c)).toEqual([])
  })
})

describe('a model the person named', () => {
  it('answers alone: when it cannot, nobody else does', async () => {
    const c = await world({ more: [HOME_SECOND], stream: () => turnedAway })
    expect(await last(c, ask({ model: await idOf(c, 'At home') }))).toMatchObject({
      failure: 'busy',
    })
    expect(asked(c)).toEqual(['h'])
  })

  it('one that is not offered is refused, never replaced', async () => {
    const c = await world()
    expect(await last(c, ask({ model: 'm-unknown' }))).toEqual({
      type: 'error',
      failure: 'unavailable',
      reason: 'model-not-available',
    })
    expect(asked(c)).toEqual([])
  })

  it('has an id that stands while the profile does, and says nothing of it', async () => {
    const c = await world()
    const before = await idOf(c, 'test profile')
    await c.w.putProfile({ ...LOCAL_PROFILE, name: 'Renamed', baseUrl: 'http://b.lan:11434/v1' })
    expect(await idOf(c, 'Renamed')).toBe(before)
    expect(JSON.stringify(await offerOf(c))).not.toMatch(/ai:p|b\.lan/)
  })
})

describe('a photo', () => {
  it('nobody looks at pictures: refused, and nothing is sent', async () => {
    const c = await world()
    expect(await last(c, ask(LOOK), { a: JPEG })).toMatchObject({ failure: 'images-not-supported' })
    expect(asked(c)).toEqual([])
  })

  it('goes to the model that was named when it can look', async () => {
    const sees = { ...HOME_SECOND, abilities: SEES }
    const c = await world({ profile: { ...LOCAL_PROFILE, abilities: SEES }, more: [sees] })
    const model = await idOf(c, 'At home')
    expect(await last(c, ask({ ...LOOK, model }), { a: JPEG })).toMatchObject({
      type: 'done',
      model: { id: model },
    })
    expect(c.w.streams[0]?.images).toHaveLength(1)
  })

  it('goes to the one the offer names when the chosen one cannot look', async () => {
    const c = await world({ more: [{ ...HOME_SECOND, abilities: SEES }] })
    const model = await idOf(c, 'test profile')
    expect(await last(c, ask({ ...LOOK, model }), { a: JPEG })).toMatchObject({
      type: 'done',
      model: { label: 'At home' },
    })
    expect(asked(c)).toEqual(['h'])
  })

  it('online needs a yes of its own, and is never passed on in silence', async () => {
    const eye = { ...CLOUD_PROFILE, abilities: SEES }
    const c = await world({
      profile: eye,
      online: true,
      more: [{ ...HOME_SECOND, abilities: SEES }],
    })
    const accepted = await yesTo(c)
    expect(await last(c, ask({ ...LOOK, accepted }), { a: JPEG })).toMatchObject({
      failure: 'consent-needed',
      for: 'images',
      destinations: [{ isNew: true }],
    })
    expect(asked(c)).toEqual([])
    const [first] = (await offerOf(c)).text
    const acceptedImages = first === undefined ? [] : [markOf(first)]
    expect(await last(c, ask({ ...LOOK, acceptedImages }), { a: JPEG })).toMatchObject({
      for: 'text',
    })
    expect(await last(c, ask({ ...LOOK, accepted, acceptedImages }), { a: JPEG })).toMatchObject({
      type: 'done',
      reach: 'hub-cloud',
    })
  })

  it('that is no picture, or too many of them, is refused before the model', async () => {
    const c = await world({ profile: { ...LOCAL_PROFILE, abilities: SEES } })
    expect(await last(c, ask(LOOK), { a: new Uint8Array([1, 2, 3]) })).toMatchObject({
      failure: 'images-not-supported',
    })
    const names = ['a', 'b', 'c', 'd', 'e']
    const many = { turns: [{ role: 'person', text: 'Look', images: names }] }
    const parts = Object.fromEntries(names.map((name) => [name, JPEG]))
    expect(await last(c, ask(many), parts)).toMatchObject({ failure: 'too-long' })
    expect(asked(c)).toEqual([])
  })
})

describe('a photo whose yes came with it: the person said none to a text online', () => {
  /** The first model online reads text only; the photo goes to the second, also online. */
  async function photoWorld() {
    let photoAccount = PLAIN
    const c = await world({
      profile: CLOUD_PROFILE,
      online: true,
      more: [{ ...SECOND, abilities: SEES }],
      accounts: accountsThat(async ({ id }) => (id === 'q' ? photoAccount : PLAIN)),
    })
    const eye = (await offerOf(c)).images
    if (eye === null || eye === undefined) throw new Error('nobody looks at pictures')
    return {
      c,
      photo: markOf(eye),
      mayUseData: () => {
        photoAccount = { ...PLAIN, usesYourData: true }
      },
    }
  }

  it('passes both gates for that destination, for no other, and only this once', async () => {
    const { c, photo } = await photoWorld()
    const once = { accepted: [photo], acceptedImages: [photo] }
    expect(await last(c, ask({ ...LOOK, ...once }), { a: JPEG })).toMatchObject({
      type: 'done',
      model: { label: 'Second' },
    })
    // A text under the same yeses comes to the first of the list, which is not that destination.
    expect(await last(c, ask(once))).toMatchObject({
      failure: 'consent-needed',
      for: 'text',
      destinations: [{ isNew: true }, { isNew: false }],
    })
    // Neither was kept: the next photo is asked about again.
    expect(await last(c, ask(LOOK), { a: JPEG })).toMatchObject({
      failure: 'consent-needed',
      for: 'images',
      destinations: [{ destinationId: photo.destinationId, isNew: true }],
    })
    expect(asked(c)).toEqual(['q'])
  })

  it('without the yes for the photo is refused for the images', async () => {
    const { c, photo } = await photoWorld()
    expect(await last(c, ask({ ...LOOK, accepted: [photo] }), { a: JPEG })).toMatchObject({
      failure: 'consent-needed',
      for: 'images',
      destinations: [{ destinationId: photo.destinationId, isNew: true }],
    })
    expect(asked(c)).toEqual([])
  })

  it('is asked again when the mark moved since the offer', async () => {
    const { c, photo, mayUseData } = await photoWorld()
    mayUseData()
    const once = { accepted: [photo], acceptedImages: [photo] }
    expect(await last(c, ask({ ...LOOK, ...once }), { a: JPEG })).toMatchObject({
      failure: 'consent-needed',
      for: 'images',
      destinations: [{ destinationId: photo.destinationId, usesYourData: true, isNew: true }],
    })
    expect(asked(c)).toEqual([])
  })
})

describe('what an administrator lets a model do in the home', () => {
  it('nothing, unless it is said for that model', async () => {
    const c = await world({ policy: { features: {} } })
    expect((await offerOf(c)).models?.[0]?.features).toEqual([])
    await last(c, ask())
    expect(c.w.streams[0]?.functions).toBeUndefined()
  })
})

describe('the conversation a request names', () => {
  it('is taken as an opaque id: no model reads it, and it is kept nowhere', async () => {
    const c = await world()
    const conversation = 'SENTINEL-CONVERSATION'
    expect(await last(c, ask({ conversation }))).toMatchObject({ type: 'done' })
    const rows = [...(c.w.world.tables.get('usage')?.values() ?? [])]
    expect(rows).toHaveLength(1)
    expect(JSON.stringify([rows, c.w.logs, c.w.streams])).not.toContain(conversation)
    expect(await last(c, ask({ conversation: '' }))).toMatchObject({ failure: 'error' })
  })
})
