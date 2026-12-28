/**
 * An answer about a photo that also reads the home (planning#1665), whose service takes no more
 * requests half way: it stays with the model it began on, and goes to nobody the person was not
 * asked about.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chatQuestionKey } from '../assist/question-key.js'
import type { AccountState } from '../assist/served.js'
import type { OpenStreamOutcome } from '../stream/model-stream.js'
import { ALICE, CLOUD_PROFILE, requestId, type StreamScript, T0 } from './support/assist-world.js'
import { type ChatWorld, linesOf, makeChatWorld, markOf } from './support/chat-world.js'
import { homePort, LIGHTS, rounds, wants, withTicket } from './support/home-port.js'
import { SEES } from './support/profile.js'

const FIRST = { ...CLOUD_PROFILE, name: 'First', abilities: SEES }
const SECOND = {
  id: 'q',
  name: 'Second',
  baseUrl: 'https://second.example.com/v1',
  abilities: SEES,
}
const PLAIN: AccountState = {
  usesYourData: false,
  resting: false,
  restingUntil: null,
  quotaMissing: false,
}
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
const turnedAway: OpenStreamOutcome = { kind: 'provider-error', code: 'rate-limited', message: 'x' }

const open: ChatWorld[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()))
})

/** The first model reads the home once, and its account rests from that moment on. */
async function restsHalfWay(afterTheHome: StreamScript, second: StreamScript = () => turnedAway) {
  let account = PLAIN
  const home = homePort(async () => {
    account = { ...PLAIN, resting: true, restingUntil: T0 + 60_000 }
    return LIGHTS
  })
  const c = await makeChatWorld({
    profile: FIRST,
    online: true,
    more: [SECOND],
    home,
    accounts: {
      of: async ({ id }) => (id === 'p' ? account : PLAIN),
      quotaMissing: async () => false,
    },
    stream: (r, o) => {
      if (r.profile.id === 'q') return second(r, o)
      return r.steps?.length ? afterTheHome(r, o) : rounds([wants('home_devices')])(r, o)
    },
  })
  open.push(c)
  const offered = await c.w.provider.getAvailability({ caller: ALICE })
  const marks = (offered.state === 'available' ? (offered.chat?.text ?? []) : []).map(markOf)
  const [first, other] = marks
  if (first === undefined || other === undefined) throw new Error('two services expected')
  await c.w.provider.answerHomeConsent({ destinations: [first], answer: 'allow', caller: ALICE })
  const send = async (acceptedImages: typeof marks) => {
    const request = {
      requestId: requestId(),
      turns: [{ role: 'person', text: 'Is this lamp on?', images: ['a'] }],
      languages: ['en'],
      accepted: marks,
      acceptedImages,
    }
    const response = await c.post({ request, images: { a: JPEG }, headers: withTicket() })
    return (await linesOf(response)).at(-1)
  }
  const switchOffFirst = () => c.w.putProfile({ ...FIRST, enabled: false })
  return {
    c,
    home,
    first,
    other,
    send,
    switchOffFirst,
    asked: () => c.w.streams.map(({ profile }) => profile.id),
  }
}

describe('a photo answer whose account begins to rest while the home is read', () => {
  it('goes on with the model it began on', async () => {
    const { first, send, asked } = await restsHalfWay(rounds('It is on.'))
    expect(await send([first])).toMatchObject({ type: 'done', model: { label: 'First' } })
    expect(asked()).toEqual(['p', 'p'])
  })

  it('ends at the limit when that one takes no more, and asks nobody else', async () => {
    const { first, send, asked, home } = await restsHalfWay(() => turnedAway)
    expect(await send([first])).toMatchObject({
      type: 'error',
      failure: 'limit-reached',
      reason: 'quotas-resting',
      retryAt: T0 + 60_000,
    })
    expect(asked()).toEqual(['p', 'p'])
    expect(home.asked).toHaveLength(1)
  })

  it('goes to nobody whose yes for the home is missing, whatever else they may be sent', async () => {
    const { first, other, send, asked } = await restsHalfWay(
      () => turnedAway,
      rounds('Never said.'),
    )
    expect(await send([first, other])).toMatchObject({
      type: 'error',
      failure: 'limit-reached',
      reason: 'quotas-resting',
    })
    expect(asked()).toEqual(['p', 'p'])
  })

  it('nor when the model it began on is switched off meanwhile', async () => {
    const world = await restsHalfWay(async () => {
      await world.switchOffFirst()
      return turnedAway
    }, rounds('Never said.'))
    expect(await world.send([world.first, world.other])).toMatchObject({ type: 'error' })
    expect(world.asked()).toEqual(['p', 'p'])
  })

  it('goes on to the next one with a yes for the photo, the text and the home', async () => {
    const { c, first, other, send, asked } = await restsHalfWay(
      () => turnedAway,
      rounds('It is on.'),
    )
    await c.w.provider.answerHomeConsent({ destinations: [other], answer: 'allow', caller: ALICE })
    expect(await send([first, other])).toMatchObject({ type: 'done', model: { label: 'Second' } })
    expect(asked()).toEqual(['p', 'p', 'q'])
  })
})

it('the question about the home names the model that asks, not the one before it', async () => {
  let account = PLAIN
  const c = await makeChatWorld({
    profile: FIRST,
    online: true,
    more: [SECOND],
    home: homePort(),
    accounts: {
      of: async ({ id }) => (id === 'p' ? account : PLAIN),
      quotaMissing: async () => false,
    },
    stream: (r, o) => {
      if (r.profile.id === 'q') return rounds([wants('home_devices')])(r, o)
      account = { ...PLAIN, resting: true, restingUntil: T0 + 60_000 }
      return turnedAway
    },
  })
  open.push(c)
  const offered = await c.w.provider.getAvailability({ caller: ALICE })
  const marks = (offered.state === 'available' ? (offered.chat?.text ?? []) : []).map(markOf)
  const [first, other] = marks
  if (first === undefined || other === undefined) throw new Error('two services expected')
  await c.w.provider.answerHomeConsent({ destinations: [first], answer: 'allow', caller: ALICE })
  // The app asks what was looked at, so it can also ask the person.
  await c.w.provider.getChatLooks({
    question: chatQuestionKey('Is this lamp on?'),
    caller: ALICE,
  })
  const request = {
    requestId: requestId(),
    turns: [{ role: 'person', text: 'Is this lamp on?', images: ['a'] }],
    languages: ['en'],
    accepted: marks,
    acceptedImages: marks,
  }
  const response = await c.post({ request, images: { a: JPEG }, headers: withTicket() })
  const last = (await linesOf(response)).at(-1)
  expect(last).toMatchObject({ type: 'error', failure: 'consent-needed', for: 'home' })
  expect(last).toMatchObject({ destinations: [{ ...other, isNew: true }] })
})
