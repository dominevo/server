/**
 * An answer about a photo that also reads the home (planning#1665), whose service takes no more
 * requests half way: it stays with the model it began on, and goes to nobody the person was not
 * asked about.
 */
import { afterEach, describe, expect, it } from 'vitest'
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
async function restsHalfWay(afterTheHome: StreamScript) {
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
    stream: (r, o) =>
      r.steps?.length ? afterTheHome(r, o) : rounds([wants('home_devices')])(r, o),
  })
  open.push(c)
  const offered = await c.w.provider.getAvailability({ caller: ALICE })
  const marks = (offered.state === 'available' ? (offered.chat?.text ?? []) : []).map(markOf)
  const [first] = marks
  if (first === undefined || marks.length !== 2) throw new Error('two services expected')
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
  return { c, home, first, send, asked: () => c.w.streams.map(({ profile }) => profile.id) }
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
})
