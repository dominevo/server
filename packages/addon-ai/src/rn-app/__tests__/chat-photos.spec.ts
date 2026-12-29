/** The photos of a message: with whom they go, when they are left out, and what comes back. */
import { beforeEach, describe, expect, it } from 'vitest'
import { type ChatPhoto, EMPTY_CHAT, reduceChat, turnsToAsk, turnsToSend } from '../chat-model.js'
import { type ChatSession, createChatSession } from '../chat-session.js'
import { photoEyeOf } from '../photo-eye.js'
import { readPhotoEye } from '../photo-kit.js'
import { said } from '../past/__tests__/fixtures.js'
import { FakeEngine } from './host-stubs/fake-engine.js'

const photo = (id: string): ChatPhoto => ({ id, width: 4, height: 3 })
const CAT = photo('cat')
const LEAF = photo('leaf')

let engine: FakeEngine
let session: ChatSession
/** The photos that are not on the phone any more. */
let gone: string[]
let discarded: string[]
let looking: Promise<void>

beforeEach(() => {
  engine = new FakeEngine()
  engine.offer([])
  gone = []
  discarded = []
  looking = Promise.resolve()
  session = createChatSession({
    ai: () => engine,
    languages: () => ['it'],
    now: () => 0,
    home: () => ({
      looks: () => Promise.resolve(null),
      answer: () => Promise.resolve(true),
      change: () => Promise.resolve(null),
    }),
    newId: () => 'talk',
    usual: () => 'auto',
    service: () => null,
    askHome: () => Promise.resolve(false),
    wait: () => new Promise(() => undefined),
    photos: () => ({
      gone: async (ids) => {
        await looking
        return ids.filter((id) => gone.includes(id))
      },
      discard: (ids) => void discarded.push(...ids),
    }),
  })
})
const heard = async (): Promise<void> => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve()
}
const send = async (text: string): Promise<void> => {
  session.type(text)
  session.send()
  await heard()
}

describe('a message with photos', () => {
  it('goes with its photos, and the next ones carry them along', async () => {
    session.attach([CAT, LEAF])
    await send('Che cosa sono?')
    expect(session.state().photos).toEqual([])
    expect(session.state().exchanges[0]?.photos).toEqual([CAT, LEAF])
    const asked = { role: 'person', text: 'Che cosa sono?', images: ['cat', 'leaf'] }
    expect(engine.runs[0]?.input.turns).toEqual([asked])
    engine.finish('Un gatto.')
    await heard()
    await send('E poi?')
    expect(engine.runs[1]?.input.turns).toEqual([
      asked,
      { role: 'assistant', text: 'Un gatto.' },
      { role: 'person', text: 'E poi?' },
    ])
  })

  it('may be a photo without a word', async () => {
    session.attach([CAT])
    await send('')
    expect(engine.runs[0]?.input.turns).toEqual([{ role: 'person', text: '', images: ['cat'] }])
  })

  it('without any photo has no list of them: an older viewer sees what it always did', async () => {
    await send('ciao')
    expect(engine.runs[0]?.input.turns[0]).not.toHaveProperty('images')
  })

  it('the consent is asked for the photos that are about to go', async () => {
    engine.answer = { state: 'consent-needed', reach: 'hub-cloud' }
    session.attach([CAT])
    await send('Che cos’è?')
    expect(engine.runs).toEqual([])
    expect(engine.consentsFor[0]).toMatchObject({ turns: [{ images: ['cat'] }] })
    engine.consent('declined')
    await heard()
    expect(engine.runs).toEqual([])
    expect(session.state()).toMatchObject({ draft: 'Che cos’è?', photos: [CAT] })
  })

  it('handed back, it has its photos again; one begun meanwhile keeps its own', async () => {
    session.attach([CAT])
    await send('Che cos’è?')
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud' })
    await heard()
    expect(session.state()).toMatchObject({ draft: 'Che cos’è?', photos: [CAT], exchanges: [] })
    await send('Che cos’è?')
    session.attach([LEAF])
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud' })
    await heard()
    expect(session.state().photos).toEqual([LEAF])
    expect(session.state().exchanges).toHaveLength(1)
  })
})

describe('the consent for photos that were sent before', () => {
  const NEEDED = { state: 'consent-needed', reach: 'hub-cloud' } as const
  const open = (): void =>
    session.open({
      conversation: 'c',
      pick: 'auto',
      exchanges: [{ ...said('Che cos’è?', 'Un gatto.'), photos: [CAT] }],
    })
  const FIRST = { role: 'person', text: 'Che cos’è?', images: ['cat'] }

  it.each([
    'declined',
    'granted',
  ] as const)('asked again: nothing goes before the yes (%s)', async (answer) => {
    open()
    engine.answer = NEEDED
    session.redo()
    await heard()
    expect(engine.runs).toEqual([])
    expect(engine.consentsFor).toMatchObject([{ conversation: 'c', turns: [FIRST] }])
    engine.consent(answer)
    await heard()
    expect(engine.runs.map(({ input }) => input.turns)).toEqual(
      answer === 'granted' ? [[FIRST]] : [],
    )
    if (answer === 'declined')
      expect(session.state().exchanges[0]?.answer).toMatchObject({ parts: [{ text: 'Un gatto.' }] })
  })

  it.each([
    'declined',
    'granted',
  ] as const)('gone on with: nothing goes before the yes (%s)', async (answer) => {
    open()
    engine.answer = NEEDED
    await send('E poi?')
    expect(engine.runs).toEqual([])
    const turns = [
      FIRST,
      { role: 'assistant', text: 'Un gatto.' },
      { role: 'person', text: 'E poi?' },
    ]
    expect(engine.consentsFor).toMatchObject([{ conversation: 'c', turns }])
    engine.consent(answer)
    await heard()
    expect(engine.runs.map(({ input }) => input.turns)).toEqual(answer === 'granted' ? [turns] : [])
    expect(session.state().draft).toBe(answer === 'granted' ? '' : 'E poi?')
  })

  it('needed only once it was sent: a redo brings its answer back, and the photo stays', async () => {
    open()
    session.redo()
    await heard()
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud', for: 'images' })
    await heard()
    expect(session.state().exchanges).toMatchObject([
      { photos: [CAT], answer: { parts: [{ text: 'Un gatto.' }] } },
    ])
    expect(session.state()).toMatchObject({ run: null, notice: { kind: 'kept' } })
    expect(engine.runs).toHaveLength(1)
  })
})

describe('a photo that could not be read when it was sent', () => {
  const failedWith = async (photo: string): Promise<unknown> => {
    const failure = { status: 'error', photo } as const
    engine.fail(failure)
    await heard()
    const answer = session.state().exchanges.at(-1)?.answer
    return answer?.phase === 'ended' && answer.end.kind === 'failed' ? answer.end.photo : undefined
  }

  it('is known by its place, in the last message or in one before', async () => {
    session.attach([CAT, LEAF])
    await send('Che cosa sono?')
    expect(await failedWith('leaf')).toEqual({ n: 2, count: 2, last: true })
    await send('E poi?')
    expect(await failedWith('cat')).toEqual({ n: 1, count: 2, last: false })
    await send('E ora?')
    expect(await failedWith('of-nobody')).toBeUndefined()
  })
})

describe('a photo that is not on the phone any more', () => {
  const open = (): void =>
    session.open({
      conversation: 'c',
      pick: 'auto',
      exchanges: [{ ...said('Che cos’è?', 'Un gatto.'), photos: [CAT, LEAF] }],
    })

  it('is left out of what is sent, and the words stay', async () => {
    gone = ['cat']
    open()
    await send('E poi?')
    expect(engine.runs[0]?.input.turns[0]).toEqual({
      role: 'person',
      text: 'Che cos’è?',
      images: ['leaf'],
    })
  })

  it('and was all there was to ask: nothing is sent, and it cannot be asked again', async () => {
    gone = ['cat']
    session.open({
      conversation: 'c',
      pick: 'auto',
      exchanges: [{ ...said('', 'Un gatto.'), photos: [CAT] }],
    })
    session.redo()
    await heard()
    expect(engine.runs).toEqual([])
    expect(session.state().run).toBeNull()
    session.redo()
    expect(session.state().run).toBeNull()
    await send('E poi?')
    // Without its question an answer would open the conversation, which some models refuse.
    expect(engine.runs[0]?.input.turns).toEqual([{ role: 'person', text: 'E poi?' }])
  })

  it('stopped while the phone is looking for it: nothing is sent', async () => {
    let found = (): void => undefined
    looking = new Promise((resolve) => (found = resolve))
    session.attach([CAT])
    await send('Che cos’è?')
    session.stop()
    found()
    await heard()
    expect(engine.runs).toEqual([])
  })
})

describe('a photo not sent', () => {
  it('is deleted when it is taken away, and when the app goes', () => {
    session.attach([CAT, LEAF])
    session.detach('cat')
    expect(session.state().photos).toEqual([LEAF])
    expect(discarded).toEqual(['cat'])
    session.leave()
    expect(session.state().photos).toEqual([])
    expect(discarded).toEqual(['cat', 'leaf'])
  })

  it('stays with its text in a new chat', () => {
    session.attach([CAT])
    session.renew()
    expect(session.state().photos).toEqual([CAT])
    expect(turnsToSend(session.state())).toEqual([{ role: 'person', text: '', images: ['cat'] }])
  })
})

it('no photo and no word is no message', () => {
  expect(reduceChat(EMPTY_CHAT, { type: 'sent', now: 0, reach: 'device' })).toBe(EMPTY_CHAT)
  expect(turnsToAsk(EMPTY_CHAT)).toEqual([])
})

describe('who looks at the photos', () => {
  const seeing = { label: 'Lince', reach: 'hub-local', provider: null } as const
  const blind = new FakeEngine().model('m1', 'Quercia 30')
  const images = { maxPerRun: 4, maxBytes: 1 }

  it('is said when it is not the one who answers', () => {
    expect(photoEyeOf('auto', [blind], seeing)).toEqual(seeing)
    expect(photoEyeOf(blind, [blind], seeing)).toEqual(seeing)
  })
  it('and not for one who sees, this device, or when nobody does', () => {
    expect(photoEyeOf(blind, [{ ...blind, images }], seeing)).toBeNull()
    expect(photoEyeOf(blind, [{ ...blind, reach: 'device' }], seeing)).toBeNull()
    expect(photoEyeOf('auto', [blind], null)).toBeNull()
  })
  it('an older viewer, or a word that is none, says nobody', () => {
    expect(readPhotoEye({ ability: 'chat', choices: [], seeing })).toEqual(seeing)
    for (const value of [
      undefined,
      {},
      { seeing: null },
      { seeing: { label: 'x', reach: 'moon' } },
    ])
      expect(readPhotoEye(value)).toBeNull()
  })
})
