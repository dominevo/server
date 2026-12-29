import { beforeEach, describe, expect, it } from 'vitest'
import { partsOf } from '../chat-model.js'
import type { ChatPick } from '../chat-pick.js'
import { type ChatSession, createChatSession } from '../chat-session.js'
import { FakeEngine } from './host-stubs/fake-engine.js'

let engine: FakeEngine
let session: ChatSession
let now: number
let usual: ChatPick | null

beforeEach(() => {
  engine = new FakeEngine()
  now = 0
  usual = 'auto'
  let talks = 0
  session = createChatSession({
    ai: () => engine,
    languages: () => ['it'],
    now: () => now,
    home: () => ({
      looks: () => Promise.resolve(null),
      answer: () => Promise.resolve(true),
      change: () => Promise.resolve(null),
    }),
    newId: () => `talk${(talks += 1)}`,
    usual: () => usual,
    service: () => null,
    askHome: () => Promise.reject(new Error('nobody asked for the home')),
    photos: () => ({ gone: async () => [], discard: () => undefined }),
    wait: () => new Promise(() => undefined),
  })
})

const type = (text: string): void => session.type(text)
const say = (text: string): void => {
  type(text)
  session.send()
}
/** Lets the promises that are settled be heard. */
const heard = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

describe('one run', () => {
  it('two quick taps on Send make one run', () => {
    type('ciao')
    session.send()
    session.send()
    expect(engine.runs).toHaveLength(1)
    expect(engine.runs[0]?.input.turns).toEqual([{ role: 'person', text: 'ciao' }])
    expect(engine.runs[0]?.input.languages).toEqual(['it'])
  })

  it('shows the pieces as they come and ends with the answer', async () => {
    say('ciao')
    engine.write('Ci')
    expect(session.state().exchanges[0]?.answer).toEqual({ phase: 'writing', parts: partsOf('Ci') })
    now = 1900
    engine.finish('Ciao!')
    await heard()
    expect(session.state().exchanges[0]?.answer).toMatchObject({
      parts: partsOf('Ciao!'),
      end: { kind: 'done', durationMs: 1900 },
    })
  })

  it('nothing is asked again by itself after a failure', async () => {
    say('ciao')
    engine.fail({ status: 'unavailable', reason: 'hub-unreachable' })
    await heard()
    expect(engine.runs).toHaveLength(1)
    session.redo()
    expect(engine.runs).toHaveLength(2)
  })

  it('Stop tells the engine and keeps the words', () => {
    say('ciao')
    engine.write('Ciao')
    session.stop()
    expect(engine.runs[0]?.cancelled).toBe(true)
    expect(session.state().exchanges[0]?.answer).toMatchObject({
      parts: partsOf('Ciao'),
      end: { kind: 'stopped' },
    })
  })
})

describe('an answer lands in the chat that asked, or nowhere', () => {
  it('a new chat stops the run and ignores what it still says', async () => {
    say('ciao')
    session.renew()
    expect(engine.runs[0]?.cancelled).toBe(true)
    engine.write('tardi')
    engine.finish('tardi')
    await heard()
    expect(session.state().exchanges).toEqual([])
  })

  it('the end of a stopped run does not end the one that follows it', async () => {
    say('ciao')
    session.stop()
    session.redo()
    // The first run settles as `cancelled` only now, with the second one open.
    await heard()
    expect(session.state().run).not.toBeNull()
    expect(session.state().exchanges[0]?.answer).toMatchObject({ phase: 'waiting' })
  })

  it('leaving the app stops the run and forgets the conversation', async () => {
    say('ciao')
    session.leave()
    expect(engine.runs[0]?.cancelled).toBe(true)
    engine.finish('tardi')
    await heard()
    expect(session.state()).toMatchObject({ exchanges: [], draft: '' })
  })
})

describe('consent', () => {
  beforeEach(() => {
    engine.answer = { state: 'consent-needed', reach: 'hub-cloud' }
  })

  it('sends nothing before the person agrees, and asks once for two taps', async () => {
    type('ciao')
    session.send()
    session.send()
    expect(engine.consentAsked).toBe(1)
    expect(engine.runs).toHaveLength(0)
    expect(session.state().draft).toBe('ciao')
    engine.consent('granted')
    await heard()
    expect(engine.runs).toHaveLength(1)
    expect(session.state().draft).toBe('')
  })

  it('declined: nothing is sent and the text stays', async () => {
    say('ciao')
    engine.consent('declined')
    await heard()
    expect(engine.runs).toHaveLength(0)
    expect(session.state()).toMatchObject({ draft: 'ciao', exchanges: [], asking: false })
  })

  it('an agreement that comes after a new chat or after leaving sends nothing', async () => {
    for (const away of [() => session.renew(), () => session.leave()]) {
      engine.answer = { state: 'consent-needed', reach: 'hub-cloud' }
      say('ciao')
      away()
      engine.consent('granted')
      await heard()
      expect(engine.runs).toHaveLength(0)
      expect(session.state().asking).toBe(false)
    }
  })

  it('a redo asks too, and keeps the old answer while the person decides', async () => {
    engine.answer = engine.ready()
    say('ciao')
    engine.finish('Ciao!')
    await heard()
    engine.answer = { state: 'consent-needed', reach: 'hub-cloud' }
    session.redo()
    expect(session.state().exchanges[0]?.answer).toMatchObject({ parts: partsOf('Ciao!') })
    engine.consent('declined')
    await heard()
    expect(engine.runs).toHaveLength(1)
    expect(session.state().exchanges[0]?.answer).toMatchObject({ parts: partsOf('Ciao!') })
  })
})

describe('asking again', () => {
  const failed = async (): Promise<void> => {
    say('ciao')
    engine.fail({ status: 'unavailable', reason: 'hub-unreachable' })
    await heard()
  }

  it('looks again who can answer, and sends when somebody can', async () => {
    await failed()
    session.redo()
    expect(engine.runs).toHaveLength(2)
    expect(session.state().notice).toBeNull()
  })

  it('says so when still nobody can, and keeps the question', async () => {
    await failed()
    engine.answer = { state: 'unavailable', reason: 'hub-unreachable' }
    session.redo()
    expect(engine.runs).toHaveLength(1)
    expect(session.state()).toMatchObject({
      notice: { kind: 'nobody' },
      exchanges: [{ question: 'ciao' }],
    })
    engine.answer = engine.ready()
    session.redo()
    expect(engine.runs).toHaveLength(2)
    expect(session.state().notice).toBeNull()
  })
})

describe('who writes', () => {
  it('the run keeps the engine it was given', () => {
    engine.answer = engine.ready({}, 'device')
    say('ciao')
    engine.answer = engine.ready({}, 'hub-local')
    expect(session.state().run?.reach).toBe('device')
  })

  it('also when the person had to agree first', async () => {
    engine.answer = { state: 'consent-needed', reach: 'hub-cloud' }
    say('ciao')
    engine.consent('granted')
    await heard()
    expect(session.state().run?.reach).toBe('hub-cloud')
  })

  it('another engine answers by the time the person agrees: the run names that one', async () => {
    engine.answer = { state: 'consent-needed', reach: 'hub-cloud' }
    say('ciao')
    engine.consent('granted')
    engine.answer = engine.ready({}, 'device')
    await heard()
    expect(session.state().run?.reach).toBe('device')
  })
})

describe('what is not sent', () => {
  it('nobody can answer: the text stays', () => {
    for (const answer of [
      { state: 'unknown' },
      { state: 'preparing', reach: 'device' },
      { state: 'unavailable', reason: 'hub-not-configured' },
    ] as const) {
      engine.answer = answer
      say('ciao')
      expect(session.state()).toMatchObject({
        draft: 'ciao',
        exchanges: [],
        notice: { kind: 'nobody' },
      })
    }
    expect(engine.runs).toHaveLength(0)
  })

  it('a message longer than the engine takes is said before it is sent', () => {
    engine.answer = engine.ready({ maxInputChars: 400 })
    say('x'.repeat(401))
    expect(engine.runs).toHaveLength(0)
    expect(session.state().notice).toMatchObject({ kind: 'too-long' })
    expect(session.state().draft).toHaveLength(401)
  })
})

describe('who a chat is given', () => {
  const LOCAL = { id: 'm1', label: 'Quercia 30' }
  const inputs = () =>
    engine.runs.map(({ input }) => ({ conversation: input.conversation, choice: input.choice }))
  const offer = (): void =>
    engine.offer([
      engine.model('m1', 'Quercia 30'),
      engine.model('m2', 'Orizzonte', {
        reach: 'hub-cloud',
        availability: { state: 'consent-needed', reach: 'hub-cloud' },
      }),
    ])

  it('an older viewer is told of no conversation and no pick', () => {
    say('ciao')
    expect(inputs()).toEqual([{ conversation: undefined, choice: undefined }])
  })

  it('each chat has a name of its own, the same for all its questions', async () => {
    offer()
    say('uno')
    engine.finish('Uno.')
    await heard()
    say('due')
    session.renew()
    say('tre')
    const names = inputs().map(({ conversation }) => conversation)
    expect(names[0]).toBeTruthy()
    expect(names[1]).toBe(names[0])
    expect(names[2]).not.toBe(names[0])
  })

  it('it keeps who it was given at its first question, whoever usually answers later', async () => {
    offer()
    usual = LOCAL
    say('uno')
    engine.finish('Uno.')
    await heard()
    usual = 'auto'
    say('due')
    session.renew()
    say('tre')
    expect(inputs().map(({ choice }) => choice)).toEqual([
      { chat: 'm1' },
      { chat: 'm1' },
      { chat: 'auto' },
    ])
  })

  it('nothing is sent while nobody knows who usually answers', () => {
    offer()
    usual = null
    say('ciao')
    expect(engine.runs).toEqual([])
    expect(session.state()).toMatchObject({ draft: 'ciao', notice: { kind: 'nobody' } })
  })

  it('a model that is gone is not replaced by another', () => {
    offer()
    session.pick({ id: 'gone', label: 'Vecchio' })
    say('ciao')
    expect(engine.runs).toEqual([])
    expect(session.state().notice).toEqual({ kind: 'nobody' })
  })

  it('one that needs a yes is picked with the yes, and not without it', async () => {
    offer()
    session.pick(LOCAL)
    session.pick({ id: 'm2', label: 'Orizzonte' })
    const { conversation } = session.state()
    expect(engine.consentsFor).toMatchObject([{ choice: { chat: 'm2' }, conversation }])
    engine.consent('declined')
    await heard()
    expect(session.state().pick).toEqual(LOCAL)
    session.pick({ id: 'm2', label: 'Orizzonte' })
    engine.consent('granted')
    await heard()
    expect(session.state().pick).toEqual({ id: 'm2', label: 'Orizzonte' })
  })

  it('an answer keeps who wrote it, and why it did without the home', async () => {
    offer()
    say('ciao')
    engine.finish('Ciao!', {
      answeredBy: { id: 'm1', label: 'Quercia 30' },
      homeLeftOut: 'declined',
    })
    await heard()
    expect(session.state().exchanges[0]?.answer).toMatchObject({
      end: { model: 'Quercia 30', homeLeftOut: 'declined' },
    })
  })
})
