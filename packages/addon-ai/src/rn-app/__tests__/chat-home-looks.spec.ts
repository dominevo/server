/** What was looked at in the home, and the person's yes to sending it: the reading of it and the conversation. */
import { beforeEach, describe, expect, it } from 'vitest'
import { type ChatSession, createChatSession } from '../chat-session.js'
import { type HomeLooks, readLooks, resultsOf } from '../home-looks.js'
import { DESTINATION, EVENTS, LIGHTS, look, said, UNREAD, WEATHER } from './fixtures-home.js'
import { FakeEngine } from './host-stubs/fake-engine.js'

let engine: FakeEngine
let session: ChatSession
let now: number
let hub: HomeLooks | null
let hears: boolean
let asked: string[]
let answers: { readonly id: string; readonly allow: boolean }[]
let questions: string[]
let decide: (allow: boolean) => void
let tick: () => void

beforeEach(() => {
  engine = new FakeEngine()
  now = 0
  hub = null
  hears = true
  asked = []
  answers = []
  questions = []
  session = createChatSession({
    ai: () => engine,
    languages: () => ['it'],
    now: () => now,
    home: () => ({
      looks: (question) => {
        asked.push(question)
        return Promise.resolve(hub)
      },
      answer: (services, allow) => {
        answers.push(...services.map(({ destinationId }) => ({ id: destinationId, allow })))
        return Promise.resolve(hears)
      },
      change: () => Promise.resolve(null),
    }),
    newId: () => 'talk',
    usual: () => 'auto',
    service: () => 'OpenAI',
    askHome: (services) => {
      questions.push(...services.map(({ provider }) => String(provider)))
      return new Promise((resolve) => {
        decide = resolve
      })
    },
    photos: () => ({ gone: async () => [], discard: () => undefined }),
    wait: () =>
      new Promise((resolve) => {
        tick = resolve
      }),
  })
})

const heard = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
}
const say = (text: string): void => {
  session.type(text)
  session.send()
}
const looks = (): readonly string[] =>
  session
    .state()
    .exchanges.at(-1)
    ?.looks.map(({ state }) => state) ?? []
const end = () => session.state().exchanges.at(-1)?.answer

describe('reading what the hub says', () => {
  it('takes a whole answer, field by field', () => {
    const view = readLooks(said([WEATHER, LIGHTS, EVENTS], { homeConsent: [DESTINATION] }))
    expect(view?.looks.map(({ block }) => block?.type)).toEqual(['values', 'devices', 'table'])
    expect(view?.looks[2]?.about).toEqual({ place: 'Giardino', count: 4, atLeast: true })
    expect(view?.looks[0]?.credit?.url).toBe('https://example.org/weather')
    expect(view?.consent).toEqual([
      { destinationId: 'd1', provider: 'OpenAI', usesYourData: false },
    ])
  })

  it.each([
    null,
    undefined,
    'x',
    {},
    { runId: 'r', looks: [] },
    said([{ id: 'a' }]),
  ])('what is not of this shape says nothing: %j', (raw) => expect(readLooks(raw)).toBeNull())

  it.each([
    { type: 'chart', points: [] },
    { type: 'devices', rows: [{ name: 'x' }] },
    { type: 'values', values: [{ label: 'rain', value: {} }] },
    { type: 'table', columns: [{ label: 'day' }], rows: [['a', 'b']] },
  ])('a result this build cannot read keeps its place: %j', (block) => {
    expect(readLooks(said([look({ block })]))?.looks[0]?.block).toEqual({ type: 'unknown' })
  })

  it.each([`x${'y'.repeat(40)}`, 'a\nb', 7, ' '])('%j is not the name of a service', (provider) => {
    const view = readLooks(said([], { homeConsent: [{ ...DESTINATION, provider }] }))
    expect(view?.consent).toEqual([{ destinationId: 'd1', provider: null, usesYourData: false }])
  })

  it('what could not be read is a result too, and one half told is dropped', () => {
    const view = readLooks(
      said([
        UNREAD,
        look({ unread: { count: 'x', items: [] } }),
        look({ unread: { count: 0, items: [] } }),
      ]),
    )
    expect(view?.looks.map(({ unread }) => unread?.count ?? null)).toEqual([5, null, null])
    expect(resultsOf(view?.looks ?? []).map(({ id }) => id)).toEqual(['d'])
  })

  it('the same result asked for twice is drawn once', () => {
    const view = readLooks(said([LIGHTS, { ...LIGHTS, id: 'z' }, WEATHER]))
    expect(resultsOf(view?.looks ?? []).map(({ id }) => id)).toEqual(['b', 'a'])
  })
})

describe('what is being looked at', () => {
  it('is read while the answer is written, and once more after it', async () => {
    say('piove?')
    hub = readLooks(said([look({ state: 'looking' })]))
    expect(asked).toEqual(['piove?'])
    tick()
    await heard()
    expect(asked).toHaveLength(2)
    expect(looks()).toEqual(['looking'])
    hub = readLooks(said([WEATHER]))
    engine.finish('Si.')
    await heard()
    expect(looks()).toEqual(['done'])
    tick()
    await heard()
    expect(asked).toHaveLength(3)
  })

  it('an earlier run of the same words is not this one', async () => {
    now = 10_000
    say('piove?')
    now = 10_600
    hub = readLooks(said([WEATHER], { ageMs: 700 }))
    tick()
    await heard()
    expect(looks()).toEqual([])
    hub = readLooks(said([WEATHER], { ageMs: 500 }))
    tick()
    await heard()
    expect(looks()).toEqual(['done'])
  })

  it('a service online: the hub hears first that this app can ask the person', async () => {
    engine.answer = engine.ready({}, 'hub-cloud')
    say('piove?')
    expect(asked).toEqual(['piove?'])
    expect(engine.runs).toHaveLength(0)
    await heard()
    expect(engine.runs).toHaveLength(1)
  })

  it('a model at home: the hub is told before the question goes, and the question does not wait', () => {
    engine.answer = engine.ready({}, 'hub-local')
    const chat = engine.chat
    let toldBefore: readonly string[] = []
    engine.chat = (input) => {
      toldBefore = [...asked]
      return chat(input)
    }
    say('piove?')
    expect(engine.runs).toHaveLength(1)
    expect(toldBefore).toEqual(['piove?'])
  })

  it('stopped before the hub heard it: nothing is sent', async () => {
    engine.answer = engine.ready({}, 'hub-cloud')
    say('piove?')
    session.stop()
    await heard()
    expect(engine.runs).toHaveLength(0)
  })

  it('a model on the device looks at nothing: the hub is not asked', async () => {
    engine.answer = engine.ready({}, 'device')
    say('piove?')
    engine.finish('Non so.')
    await heard()
    expect(asked).toEqual([])
  })

  it('goes with a redo, and comes back with the answer that comes back', async () => {
    say('piove?')
    hub = readLooks(said([WEATHER]))
    engine.finish('Si.')
    await heard()
    hub = null
    session.redo()
    expect(looks()).toEqual([])
    engine.fail({ status: 'unavailable', reason: 'hub-unreachable' })
    await heard()
    expect(end()).toMatchObject({ phase: 'ended', end: { kind: 'done' } })
    expect(looks()).toEqual(['done'])
  })

  it('belongs to its own message', async () => {
    say('ciao')
    engine.finish('Ciao!')
    await heard()
    say('piove?')
    hub = readLooks(said([WEATHER]))
    engine.finish('Si.')
    await heard()
    expect(session.state().exchanges.map((exchange) => exchange.looks.length)).toEqual([0, 1])
  })

  it('of a chat that is gone lands nowhere', async () => {
    say('piove?')
    session.renew()
    hub = readLooks(said([WEATHER]))
    await heard()
    expect(session.state().exchanges).toEqual([])
  })
})

describe('the data of the home and a service online', () => {
  const stopped = async (): Promise<void> => {
    say('quanto abbiamo consumato?')
    hub = readLooks(said([], { homeConsent: [DESTINATION] }))
    engine.fail({ status: 'error' })
    await heard()
  }

  it('the person is asked, no error is shown, and a yes asks the same again', async () => {
    await stopped()
    expect(questions).toEqual(['OpenAI'])
    expect(end()?.phase).toBe('waiting')
    expect(engine.runs).toHaveLength(1)
    now = 9_000
    decide(true)
    await heard()
    expect(answers).toEqual([{ id: 'd1', allow: true }])
    expect(engine.runs).toHaveLength(2)
    expect(engine.runs[1]?.input.turns).toEqual(engine.runs[0]?.input.turns)
    now = 10_000
    hub = readLooks(said([LIGHTS]))
    engine.finish('Dieci.')
    await heard()
    // The time the person took to decide is not the answer's.
    expect(end()).toMatchObject({ end: { kind: 'done', durationMs: 1_000 } })
  })

  it('a no is told to the hub too, and the answer comes without the home', async () => {
    await stopped()
    decide(false)
    await heard()
    expect(answers).toEqual([{ id: 'd1', allow: false }])
    expect(engine.runs).toHaveLength(2)
  })

  it('stopped while the question is open: a yes given then sends nothing', async () => {
    await stopped()
    session.stop()
    decide(true)
    await heard()
    expect(answers).toEqual([])
    expect(engine.runs).toHaveLength(1)
    expect(end()).toMatchObject({ end: { kind: 'stopped' } })
  })

  it('asked once for a message: needed again, it fails as anything else', async () => {
    await stopped()
    decide(true)
    await heard()
    engine.fail({ status: 'error' })
    await heard()
    expect(questions).toHaveLength(1)
    expect(end()).toMatchObject({ end: { kind: 'failed' } })
  })

  it('a hub that did not hear the answer is not asked again', async () => {
    hears = false
    await stopped()
    decide(true)
    await heard()
    expect(engine.runs).toHaveLength(1)
    expect(end()).toMatchObject({ end: { kind: 'failed' } })
  })

  it('an error for another reason stays an error, without a question', async () => {
    say('ciao')
    engine.fail({ status: 'error' })
    await heard()
    expect(questions).toEqual([])
    expect(end()).toMatchObject({ end: { kind: 'failed' } })
  })
})
