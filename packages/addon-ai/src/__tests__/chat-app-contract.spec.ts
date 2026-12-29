/**
 * The Chat app and the hub's chat route against each other (planning#1563): the app's REAL conversation asks the REAL
 * route over a socket. Between the two stands `support/hub-kit.ts`, which does what the viewer does. A change of the
 * request, of a failure or of a limit on either side ends here.
 */
import type { AiAvailability } from '@dominevo/viewer-kit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '../../i18n/en.json'
import it_ from '../../i18n/it.json'
import { ChatRequestSchema } from '../assist/chat-contract.js'
import { chatQuestionKey } from '../assist/question-key.js'
import { answererOf } from '../rn-app/chat-answerer.js'
import { CHAT_INSTRUCTIONS } from '../rn-app/chat-instructions.js'
import { reachedLimit } from '../rn-app/chat-limit.js'
import { type AnswerEnd, partsOf } from '../rn-app/chat-model.js'
import { failureNote, type Note, nobodyNote, unavailableNote } from '../rn-app/chat-notes.js'
import { type ChatSession, createChatSession } from '../rn-app/chat-session.js'
import { readLooks } from '../rn-app/home-looks.js'
import wire from './fixtures/ai-chat-wire.json'
import {
  ALICE,
  type AssistWorldOptions,
  CLOUD_PROFILE,
  LOCAL_PROFILE,
} from './support/assist-world.js'
import {
  type ChatWorld,
  deviceHeaders,
  makeChatWorld,
  says,
  saysThenHangs,
  tokenHeaders,
} from './support/chat-world.js'
import { homePort, rounds, wants, withTicket } from './support/home-port.js'
import { failureForApp, HubKit, lineOf } from './support/hub-kit.js'

const IN_APP = { onWeb: false, canPick: true }
const LIMITS = { contextTokens: null, maxInputChars: 6000, maxOutputChars: 4000, maxBatch: 1 }

interface App {
  readonly world: ChatWorld
  readonly kit: HubKit
  readonly session: ChatSession
  /** Writes a message and sends it, as two taps do. */
  readonly say: (text: string) => void
  /** Until no answer is being written. */
  readonly ended: () => Promise<void>
  /** How the last answer ended. */
  readonly end: () => AnswerEnd | null
  /** The card under the last answer. */
  readonly note: () => Note | null
}

const open: ChatWorld[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(open.splice(0).map((world) => world.close()))
})

/** `allow`: what the person says about the data of the home, when asked. */
async function appOn(options: AssistWorldOptions = {}, allow = false): Promise<App> {
  const world = await makeChatWorld({ stream: says(['Hello', ' there.']), ...options })
  open.push(world)
  const kit = new HubKit(world, options.home === undefined ? undefined : withTicket())
  await kit.read()
  const session = createChatSession({
    ai: () => kit,
    languages: () => ['en'],
    now: () => world.w.now(),
    home: () => ({
      looks: async (text) =>
        readLooks(
          await world.w.provider.getChatLooks({ question: chatQuestionKey(text), caller: ALICE }),
        ),
      answer: async (destinations, yes) => {
        await world.w.provider.answerHomeConsent({
          destinations: destinations.map(({ destinationId, usesYourData }) => ({
            destinationId,
            usesYourData,
          })),
          answer: yes ? 'allow' : 'not-this-time',
          caller: ALICE,
        })
        return true
      },
      change: async () => null,
    }),
    newId: () => 'talk',
    usual: () => 'auto',
    service: () => null,
    askHome: () => Promise.resolve(allow),
    photos: () => ({ gone: async () => [], discard: () => undefined }),
    wait: () => new Promise((resolve) => setTimeout(resolve, 5)),
  })
  const end = (): AnswerEnd | null => {
    const answer = session.state().exchanges.at(-1)?.answer
    return answer?.phase === 'ended' ? answer.end : null
  }
  return {
    world,
    kit,
    session,
    say: (text) => {
      session.type(text)
      session.send()
    },
    ended: () =>
      vi.waitFor(() => {
        expect(session.state().run).toBeNull()
        expect(session.state().asking).toBe(false)
      }),
    end,
    note: () => {
      const last = end()
      return last?.kind === 'failed'
        ? failureNote({ ...last, partial: false }, world.w.now(), 'en-GB', IN_APP)
        : null
    },
  }
}

const catalogs: readonly Readonly<Record<string, string>>[] = [en, it_]
const hasWords = ({ key, nextKey }: Note): void => {
  for (const id of nextKey === undefined ? [key] : [key, nextKey])
    for (const catalog of catalogs) expect(catalog[id], id).toEqual(expect.any(String))
}

describe('the home', () => {
  const lights = () =>
    appOn({
      home: homePort(),
      stream: rounds([wants('home_devices', { room: 'kitchen' })], 'It is on.'),
    })

  it('the figures of the hub reach the app beside the words of the model', async () => {
    const app = await lights()
    app.say('Is the light on?')
    await app.ended()
    await vi.waitFor(() =>
      expect(app.session.state().exchanges[0]?.looks).toMatchObject([
        { function: 'home_devices', state: 'done', block: { type: 'devices' } },
      ]),
    )
    expect(app.end()).toMatchObject({ kind: 'done' })
  })

  it.each([
    [true, 'It is on.', 1],
    [false, 'Without the home.', 0],
  ])('a model online: the person says %s, once, and the same tap is answered', async (allow, text, reads) => {
    const home = homePort()
    const withHome = rounds([wants('home_devices')])
    const app = await appOn(
      {
        profile: CLOUD_PROFILE,
        online: true,
        home,
        stream: (request, opts) =>
          request.functions === undefined
            ? rounds('Without the home.')(request, opts)
            : request.steps?.length
              ? rounds('It is on.')(request, opts)
              : withHome(request, opts),
      },
      allow,
    )
    await app.kit.requestConsent()
    app.say('Is the light on?')
    await app.ended()
    expect(app.end()).toMatchObject({ kind: 'done', reach: 'hub-cloud' })
    expect(app.session.state().exchanges.map(({ answer }) => answer)).toMatchObject([
      { parts: partsOf(text) },
    ])
    expect(home.asked).toHaveLength(reads)
    expect(app.kit.sent).toHaveLength(2)
  })
})

describe('a conversation', () => {
  it('is taken by the route as the app sends it, and answered with its history', async () => {
    const app = await appOn()
    app.say('Hi')
    await app.ended()
    app.say('And now?')
    await app.ended()
    expect(app.kit.sent).toHaveLength(2)
    for (const body of app.kit.sent) expect(ChatRequestSchema.safeParse(body).success).toBe(true)
    expect(app.session.state().exchanges.map(({ answer }) => answer)).toEqual(
      ['Hello there.', 'Hello there.'].map((text) => ({
        phase: 'ended',
        parts: partsOf(text),
        end: expect.objectContaining({ kind: 'done', reach: 'hub-local' }),
      })),
    )
    const asked = app.world.w.streams.at(-1)
    expect(asked?.history).toEqual([
      { role: 'user', text: 'Hi' },
      { role: 'assistant', text: 'Hello there.' },
    ])
    expect(asked?.prompt).toBe('And now?')
    expect(asked?.system).toContain(CHAT_INSTRUCTIONS)
  })

  it('a stop reaches the model, and the next question joins the one without an answer', async () => {
    const held = saysThenHangs([])
    const answer = says(['Yes.'])
    let runs = 0
    const app = await appOn({
      stream: (request, opts) => {
        runs += 1
        return runs === 1 ? held.script(request, opts) : answer(request, opts)
      },
    })
    app.say('First')
    await vi.waitFor(() => expect(held.signals).toHaveLength(1))
    app.session.stop()
    expect(app.end()).toEqual({ kind: 'stopped' })
    await vi.waitFor(() => expect(held.signals[0]?.aborted).toBe(true))
    // The stopped run gives its place back when the hub has heard of the stop.
    await vi.waitFor(async () => {
      if (app.session.state().exchanges.length === 1) app.say('Second')
      else app.session.redo()
      await app.ended()
      expect(app.end()).toMatchObject({ kind: 'done' })
    })
    expect(app.kit.sent.at(-1)?.turns).toEqual([
      { role: 'person', text: 'First' },
      { role: 'person', text: 'Second' },
    ])
    expect(app.world.w.streams.at(-1)).toMatchObject({ history: [], prompt: 'First\n\nSecond' })
  })

  it('an online model is asked only after the person agreed to it, by its name', async () => {
    const app = await appOn({ profile: CLOUD_PROFILE, online: true })
    app.say('Hi')
    await app.ended()
    expect(app.end()).toMatchObject({ kind: 'done', reach: 'hub-cloud' })
    expect(app.kit.sent).toHaveLength(1)
  })
})

describe('the longest message', () => {
  it('is the same on both sides, to the character', async () => {
    const maxInputChars = CHAT_INSTRUCTIONS.length + 50
    const app = await appOn({ policy: { maxInputChars } })
    app.say('x'.repeat(51))
    expect(app.kit.sent).toHaveLength(0)
    expect(app.session.state().notice).toEqual({ kind: 'too-long', maxChars: 50 })
    app.say('x'.repeat(50))
    await app.ended()
    expect(app.end()).toMatchObject({ kind: 'done' })

    const [body] = app.kit.sent
    const refused = await app.world.post({
      request: { ...body, turns: [{ role: 'person', text: 'x'.repeat(51) }] },
    })
    expect(lineOf(await refused.text())).toMatchObject({ failure: 'too-long' })
  })
})

/** The limit as the hub names it, and as the app understood it without being told the name. */
const NAMED = { 'runs-per-minute': 'minute', 'tokens-per-day': 'day' } as const

describe('a limit', () => {
  /** The least a day may be set to: one answer uses it up. */
  const DAY = 1000
  const stream = says(['Hello'], { inputTokens: DAY, outputTokens: 1, truncated: false })
  const reach = async (policy: AssistWorldOptions['policy']): Promise<App> => {
    const app = await appOn({ profile: CLOUD_PROFILE, online: true, policy, stream })
    await app.kit.requestConsent()
    app.say('Hi')
    await app.ended()
    app.say('Again')
    await app.ended()
    return app
  }
  const understoodAsNamed = (app: App): void => {
    const line = app.kit.lines.at(-1)
    if (line?.type !== 'error' || line.failure !== 'limit-reached' || line.limit === undefined)
      throw new Error('the route named no limit')
    // The clock of this world stands still, so the app's time is the hub's wait to the millisecond.
    const passesAt = app.world.w.now() + (line.retryAfterMs ?? Number.NaN)
    expect(app.end()).toMatchObject({
      kind: 'failed',
      limit: { kind: NAMED[line.limit], passesAt },
    })
  }

  it('of a minute is told as one', async () => {
    const app = await reach({ runsPerMinute: 1 })
    understoodAsNamed(app)
    expect(app.note()).toEqual({ key: 'chat.limit.minute', action: 'retry' })
  })

  it("of the day is told with midnight UTC in the person's own time", async () => {
    const app = await reach({ dailyTokensPerPerson: DAY })
    understoodAsNamed(app)
    vi.stubEnv('TZ', 'Europe/Rome')
    expect(app.note()).toEqual({
      key: 'chat.limit.day.on',
      vars: { day: 'Friday 16 January', time: '01:00' },
      action: 'retry',
    })
    vi.stubEnv('TZ', 'America/New_York')
    expect(app.note()).toMatchObject({ key: 'chat.limit.day.at', vars: { time: '19:00' } })
  })

  it('has passed when the app says so', async () => {
    const app = await reach({ dailyTokensPerPerson: DAY })
    const last = app.end()
    if (last?.kind !== 'failed' || last.limit?.kind !== 'day') throw new Error('no limit of a day')
    app.world.w.advance(last.limit.passesAt - app.world.w.now())
    expect(app.note()?.key).toBe('chat.limit.now')
    app.session.redo()
    await app.ended()
    expect(app.end()).toMatchObject({ kind: 'done' })
  })
})

describe('a hub that changed under the app', () => {
  it('the person may not use the assistant any more', async () => {
    const app = await appOn()
    // How the hub's own gate and the route word it for whoever no longer holds the feature.
    for (const headers of [tokenHeaders('alice'), deviceHeaders('alice')]) {
      app.kit.headers = headers
      app.say('Hi')
      await app.ended()
      expect(app.note()?.key).toBe('chat.none.hub-not-permitted')
    }
    await app.kit.read({ userId: 'alice', isAdmin: false, features: [] })
    expect(answererOf(app.kit.availability())).toEqual({
      kind: 'none',
      reason: 'hub-not-permitted',
    })
  })

  it('a sign-in that ran out is not "may not"', async () => {
    const app = await appOn()
    app.kit.headers = {}
    app.say('Hi')
    await app.ended()
    expect(app.note()?.key).toBe('chat.failed.session')
  })

  it('the model is no longer served: said on the answer, then above the conversation', async () => {
    const app = await appOn()
    await app.world.w.putProfile({ ...LOCAL_PROFILE, enabled: false })
    app.say('Hi')
    await app.ended()
    expect(app.note()?.key).toBe('chat.none.hub-not-configured')
    await app.kit.read()
    app.say('Again')
    expect(app.kit.sent).toHaveLength(1)
    expect(app.session.state().notice).toEqual({ kind: 'nobody' })
  })
})

describe('nobody can answer', () => {
  const above = (availability: AiAvailability, onWeb: boolean): Note | null =>
    nobodyNote(answererOf(availability), { onWeb, canPick: true })

  it('a hub without a model for the apps', async () => {
    const app = await appOn({ profile: null })
    expect(above(app.kit.availability(), true)?.key).toBe('chat.none.hub-not-configured')
  })

  it('a model that runs on a node holds no conversation: updating the hub would not help', async () => {
    const app = await appOn({
      profile: {
        id: 'p',
        kind: 'managed-local',
        baseUrl: undefined,
        runtime: {
          nodeId: 'agent-1',
          engine: 'llama-cpp',
          model: { kind: 'catalog', catalogId: 'llm-qwen2.5-1.5b-instruct-q4' },
        },
      },
    })
    const note = above(app.kit.availability(), true)
    expect(note?.key).toBe('chat.none.not-supported')
    expect(note?.action).toBe('settings')
    // This app comes from the hub that serves the route: neither is ever too old for the other.
    for (const catalog of catalogs)
      expect(catalog[note?.nextKey ?? '']).not.toMatch(/update|aggiorna/i)
  })
})

describe('every end the route has', () => {
  it('has its words in the app, in both languages', () => {
    const told = wire.runs.flatMap(({ body }) => {
      const line = lineOf(body.trimEnd().split('\n').at(-1) ?? '')
      if (line.type !== 'error') return []
      const failure = failureForApp(line, LIMITS)
      const wait = failure.status === 'limit-reached' ? reachedLimit(failure.retryAfterMs, 0) : null
      hasWords(failureNote({ failure, limit: wait, partial: false }, 0, 'en', IN_APP))
      return [line.failure]
    })
    expect(new Set(told).size).toBe(9)
    const onItsWay = lineOf(
      '{"type":"error","failure":"unavailable","reason":"model-preparing","progress":0.4}',
    )
    if (onItsWay.type !== 'error') throw new Error('no end')
    const failure = failureForApp(onItsWay, LIMITS)
    const note = failureNote({ failure, limit: null, partial: false }, 0, 'en', IN_APP)
    expect(note.key).toBe('chat.none.model-preparing')
    hasWords(note)
    hasWords(unavailableNote('language-not-supported', IN_APP))
  })
})
