/**
 * A chat that proposes a change of the home (planning#1665, D1294): what the model reads of it, what
 * only the app gets, how many there may be, and what the model is told afterwards. The route, the
 * runner and the loop are the real ones; the model and the hub's two doors are scripted.
 *
 * Disarm checks: the token left in the model's text; the limit of changes dropped; `changes` passed
 * whatever the person said about their home; `readsHome` not told of them; `countInWords` returning
 * the value; the temperature sent for every profile.
 */

import type { HomeChangeSaid, McpCallForOutput } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { HOME_TEMPERATURE } from '../assist/chat-run.js'
import { HOME_MAX_CHANGES } from '../assist/home-functions.js'
import { chatQuestionKey } from '../assist/question-key.js'
import {
  ALICE,
  type AssistWorldOptions,
  CLOUD_PROFILE,
  LOCAL_PROFILE,
  requestId,
} from './support/assist-world.js'
import { type ChatWorld, linesOf, makeChatWorld, yes } from './support/chat-world.js'
import { homePort, LIGHTS, PROPOSED, rounds, wants, withTicket } from './support/home-port.js'

const open: ChatWorld[] = []
async function world(options: AssistWorldOptions): Promise<ChatWorld> {
  const c = await makeChatWorld(options)
  open.push(c)
  return c
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()))
})

const QUESTION = 'Turn off the table light'
const send = async (c: ChatWorld, over: Record<string, unknown> = {}) => {
  await looksOf(c)
  const request = {
    requestId: requestId(),
    turns: [{ role: 'person', text: QUESTION }],
    languages: ['en'],
    acceptedReach: 'hub-local',
    ...over,
  }
  return linesOf(await c.post({ request, headers: withTicket() }))
}
const looksOf = (c: ChatWorld) =>
  c.w.provider.getChatLooks({ question: chatQuestionKey(QUESTION), caller: ALICE })
const toldOf = (c: ChatWorld, round = 1): readonly string[] =>
  c.w.streams[round]?.steps?.at(-1)?.results.map(({ text }) => text) ?? []

const said = (became: HomeChangeSaid['became']): HomeChangeSaid => ({
  action: 'turn_off',
  value: null,
  names: ['SENTINEL-LAMP'],
  became,
  failed: [],
})

describe('a proposed change', () => {
  it('gives its token to the app and only says to the model that a card waits', async () => {
    const c = await world({
      home: homePort(async () => PROPOSED),
      stream: rounds([wants('home_switch', { on: false })], 'Shall I?'),
    })
    const lines = await send(c)
    const [told] = toldOf(c)
    expect(told).toContain('Table light')
    expect(told).toContain('nothing has changed yet')
    expect(JSON.stringify([lines, c.w.streams, c.w.logs])).not.toMatch(/token-SENTINEL|4711/)
    expect(await looksOf(c)).toMatchObject({
      looks: [
        {
          function: 'home_switch',
          state: 'done',
          proposal: { status: 'proposed', token: 'token-SENTINEL', expiresInMs: 120_000 },
        },
      ],
    })
  })

  it('that the hub does not propose is told with its reason, and the app gets it too', async () => {
    const refusal = {
      status: 'not_proposed',
      reason: 'not_allowed',
      about: 'Heater',
      hint: 'This person may not change it.',
    }
    const c = await world({
      home: homePort(async () => ({ status: 'ok', result: refusal })),
      stream: rounds([wants('home_switch')], 'You may not.'),
    })
    await send(c)
    expect(toldOf(c)[0]).toContain('This person may not change it.')
    expect(await looksOf(c)).toMatchObject({ looks: [{ state: 'done', proposal: refusal }] })
  })

  it('answered in a shape that is no proposal shows no card', async () => {
    const c = await world({
      home: homePort(async () => ({ status: 'ok', result: { status: 'proposed', token: 'x' } })),
      stream: rounds([wants('home_switch')], 'It did not work.'),
    })
    await send(c)
    expect(await looksOf(c)).toMatchObject({ looks: [{ state: 'failed' }] })
    expect(JSON.stringify(await looksOf(c))).not.toContain('proposal')
  })

  it(`stops at ${HOME_MAX_CHANGES} in one answer; one that proposed nothing does not count`, async () => {
    const answers: McpCallForOutput[] = [
      {
        status: 'ok',
        result: { status: 'not_proposed', reason: 'already', about: null, hint: 'It is off.' },
      },
    ]
    const home = homePort(async () => answers.shift() ?? PROPOSED)
    const c = await world({
      home,
      stream: rounds(
        Array.from({ length: HOME_MAX_CHANGES + 2 }, () => wants('home_switch')),
        'Three cards.',
      ),
    })
    await send(c)
    expect(home.asked).toHaveLength(HOME_MAX_CHANGES + 1)
    expect(toldOf(c).at(-1)).toContain('No more than 3 changes')
    expect((await looksOf(c))?.looks).toHaveLength(HOME_MAX_CHANGES + 1)
  })

  it('is written on the usage row as a name and a word, never with what was asked', async () => {
    const c = await world({
      home: homePort(async () => PROPOSED),
      stream: rounds(
        [wants('home_switch', { name: 'SENTINEL-ARG' }), wants('SENTINEL-MADE-UP')],
        'Ok.',
      ),
    })
    await send(c)
    const rows = JSON.stringify([...(c.w.world.tables.get('usage')?.values() ?? [])])
    expect(rows).toContain(
      '"functions":[{"function":"home_switch","outcome":"proposed"},{"function":"unknown","outcome":"unknown-tool"}]',
    )
    expect(rows).not.toMatch(/SENTINEL|Table light/)
  })
})

describe('what became of a change', () => {
  it('is told to the model with the next question, as data', async () => {
    const c = await world({
      home: homePort(async () => LIGHTS, [said('declined')]),
      stream: rounds('Fine.'),
    })
    await send(c)
    const system = c.w.streams[0]?.system ?? ''
    expect(system).toMatch(/BEGIN CHANGES (\S+)\n.*SENTINEL-LAMP.*said no.*\nEND CHANGES \1/s)
  })

  it('goes to a model online only with the yes about the home', async () => {
    const c = await world({
      profile: CLOUD_PROFILE,
      online: true,
      home: homePort(async () => LIGHTS, [said('done')]),
      stream: rounds('Fine.', 'The lamp is off now.'),
    })
    const offered = await c.w.provider.getAvailability({ caller: ALICE })
    const destinationId =
      offered.state === 'available' ? (offered.chat?.text[0]?.destinationId ?? '') : ''
    const online = { acceptedReach: 'hub-cloud', accepted: yes(destinationId) }
    await send(c, online)
    expect(c.w.streams).toHaveLength(1)
    expect(JSON.stringify(c.w.streams)).not.toContain('SENTINEL-LAMP')
    await c.w.provider.answerHomeConsent({
      destinations: yes(destinationId),
      answer: 'allow',
      caller: ALICE,
    })
    await send(c, online)
    expect(c.w.streams[1]?.system).toContain('SENTINEL-LAMP')
    // No setting a service online may turn away.
    expect(c.w.streams[1]?.temperature).toBeUndefined()

    // The answer that followed says the home too: with the yes taken back it goes nowhere.
    await c.w.provider.answerHomeConsent({
      destinations: yes(destinationId),
      answer: 'ask-again',
      caller: ALICE,
    })
    const turns = [
      { role: 'person', text: QUESTION },
      { role: 'assistant', text: 'The lamp is off now.' },
      { role: 'person', text: QUESTION },
    ]
    expect((await send(c, { ...online, turns })).at(-1)).toMatchObject({
      failure: 'consent-needed',
      for: 'home',
    })
    expect(c.w.streams).toHaveLength(2)
  })
})

describe('what the model is asked with', () => {
  it('reads a count that stopped at its limit as "or more"', async () => {
    const many = {
      about: { place: null, count: 200, atLeast: true },
      block: null,
      more: 0,
      hint: null,
      unread: null,
      credit: null,
    }
    const c = await world({
      home: homePort(async () => ({ status: 'ok', result: many })),
      stream: rounds([wants('home_devices')], 'Many.'),
    })
    await send(c)
    expect(toldOf(c)[0]).toContain('"count":"200 or more"')
    expect(toldOf(c)[0]).not.toContain('atLeast')
    expect(await looksOf(c)).toMatchObject({ looks: [{ about: { count: 200, atLeast: true } }] })
  })

  it('a model of the house reads the home at a low temperature, unless its profile says one', async () => {
    const asked = async (options: AssistWorldOptions) => {
      const c = await world({ stream: rounds('Fine.'), ...options })
      await send(c)
      return c.w.streams[0]?.temperature
    }
    expect(await asked({ home: homePort() })).toBe(HOME_TEMPERATURE)
    expect(await asked({})).toBeUndefined()
    expect(
      await asked({ home: homePort(), profile: { ...LOCAL_PROFILE, temperature: 0.9 } }),
    ).toBeUndefined()
  })
})
