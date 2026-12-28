/**
 * What a yes for the reach alone covers (planning#1665): `generate` and `translate` of an app that
 * names no destination go to ONE service online, and never on to another.
 */
import type { LlmGenerateResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { AccountState } from '../assist/served.js'
import {
  ALICE,
  type AssistWorld,
  type AssistWorldOptions,
  CLOUD_PROFILE,
  makeAssistWorld,
  okAnswer,
  requestId,
  writeOf,
} from './support/assist-world.js'

const FIRST = { ...CLOUD_PROFILE, name: 'First' }
const SECOND = { id: 'q', name: 'Second', baseUrl: 'https://second.example.com/v1' }
const HOME = { id: 'h', name: 'At home', baseUrl: 'http://ollama.lan:11434/v1' }
const TIRED: LlmGenerateResult = { ok: false, code: 'rate-limited', message: 'later' }
const PLAIN: AccountState = {
  usesYourData: false,
  resting: false,
  restingUntil: null,
  quotaMissing: false,
}

/** The first service online turns every call away, and rests from the first one on. */
async function firstRests(over: Partial<AssistWorldOptions> = {}): Promise<AssistWorld> {
  let resting = false
  return makeAssistWorld({
    profile: FIRST,
    online: true,
    accounts: {
      of: async ({ id }) => (id === 'p' && resting ? { ...PLAIN, resting } : PLAIN),
      quotaMissing: async () => false,
    },
    script: ({ profile }) => {
      if (profile.id !== 'p') return okAnswer('{"translations":["Ciao"]}')
      resting = true
      return TIRED
    },
    ...over,
  })
}
const askedOf = (w: AssistWorld) => w.calls.map(({ profile }) => profile.id)
const RESTS = { status: 'limit-reached', reason: 'quotas-resting' }

const VERBS = [
  [
    'generate',
    (w: AssistWorld, over: Record<string, unknown> = {}) =>
      w.provider.generate({
        requestId: requestId(),
        acceptedReach: 'hub-cloud',
        prompt: 'Say hello.',
        languages: ['en'],
        caller: ALICE,
        ...over,
      }),
  ],
  [
    'translate',
    (w: AssistWorld, over: Record<string, unknown> = {}) =>
      w.provider.translate({
        requestId: requestId(),
        acceptedReach: 'hub-cloud',
        texts: ['Hello'],
        from: 'en',
        to: 'it',
        caller: ALICE,
        ...over,
      }),
  ],
] as const

describe.each(VERBS)('%s with a yes for the reach alone', (_verb, run) => {
  it('never goes on to another service online', async () => {
    const w = await firstRests({ more: [SECOND] })
    expect(await run(w)).toMatchObject(RESTS)
    // It rests before the run begins now: that opens the way to nobody else either.
    expect(await run(w)).toMatchObject(RESTS)
    expect(askedOf(w)).toEqual(['p'])
  })

  it('goes on to a model of the house, and names it', async () => {
    const w = await firstRests({ more: [SECOND, HOME] })
    expect(await run(w)).toMatchObject({
      status: 'done',
      reach: 'hub-local',
      model: { label: 'At home' },
    })
    expect(askedOf(w)).toEqual(['p', 'h'])
  })

  it('goes on to the other one with a yes that names it', async () => {
    const w = await firstRests({ more: [SECOND] })
    const offered = await w.provider.getAvailability({ caller: ALICE })
    const accepted = (offered.state === 'available' ? (offered.chat?.text ?? []) : []).map(
      ({ destinationId, usesYourData }) => ({ destinationId, usesYourData }),
    )
    expect(await run(w, { accepted })).toMatchObject({
      status: 'done',
      reach: 'hub-cloud',
      model: { id: expect.any(String), label: 'Second' },
    })
  })
})

it('a repair does not follow the model to another service online', async () => {
  let move: () => Promise<unknown> = async () => undefined
  const w = await makeAssistWorld({
    profile: FIRST,
    online: true,
    script: async () => {
      await move()
      return okAnswer('not what was asked')
    },
  })
  move = async () => {
    move = async () => undefined
    await w.putProfile({ ...FIRST, baseUrl: SECOND.baseUrl })
    const view = await w.provider.getPolicy({})
    await w.provider.setPolicy(writeOf(view, { automatic: { chat: ['ai:p'] } }))
  }
  const [, generate] = VERBS[0]
  const schema = { type: 'object', properties: { title: { type: 'string', maxLength: 9 } } }
  expect(await generate(w, { schema })).toMatchObject({ status: 'consent-needed', for: 'text' })
  expect(w.calls).toHaveLength(1)
})

it('a repair sent online after the model left the house is the one online for the run', async () => {
  let resting = true
  let move: () => Promise<unknown> = async () => undefined
  const w = await makeAssistWorld({
    profile: { ...FIRST, baseUrl: HOME.baseUrl },
    online: true,
    more: [SECOND],
    accounts: {
      of: async ({ id }) => (id === 'q' ? { ...PLAIN, resting } : PLAIN),
      quotaMissing: async () => false,
    },
    script: async ({ profile }) => {
      if (profile.id === 'q') return okAnswer('{"title":"Never"}')
      if (w.calls.length > 1) return TIRED
      await move()
      return okAnswer('not what was asked')
    },
  })
  const listed = async () => {
    const view = await w.provider.getPolicy({})
    await w.provider.setPolicy(writeOf(view, { automatic: { chat: ['ai:q', 'ai:p'] } }))
  }
  await listed()
  move = async () => {
    await w.putProfile({ ...FIRST, baseUrl: 'https://third.example.com/v1' })
    await listed()
    // The other service takes requests again.
    resting = false
  }
  const [, generate] = VERBS[0]
  const schema = { type: 'object', properties: { title: { type: 'string', maxLength: 9 } } }
  expect(await generate(w, { schema })).toMatchObject({ status: 'busy' })
  expect(askedOf(w)).toEqual(['p', 'p'])
})
