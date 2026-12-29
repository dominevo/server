/** When the chat on the screen is written down, and when it must not be. */
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeEngine } from '../../__tests__/host-stubs/fake-engine.js'
import { FakeFiles, MAX_TOTAL } from '../../__tests__/host-stubs/fake-files.js'
import { type AnswerEnd, answerText } from '../../chat-model.js'
import { type ChatSession, createChatSession } from '../../chat-session.js'
import { type ChatKeeper, createChatKeeper } from '../chat-keeper.js'
import { type ChatStore, createChatStore, type Removal } from '../chat-store.js'
import { T0 } from './fixtures.js'

let engine: FakeEngine
let files: FakeFiles
let store: ChatStore | null
let session: ChatSession
let keeper: ChatKeeper
let photos: { readonly kept: string[]; readonly gone: string[]; readonly refused: string[] }
let unkept: number[]

const storeOf = (of: FakeFiles): ChatStore =>
  createChatStore({ files: of, now: () => T0, trouble: () => undefined })
const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const ask = async (question: string): Promise<void> => {
  session.type(question)
  session.send()
  await turn()
}
const talk = async (question: string, answer: string): Promise<void> => {
  await ask(question)
  engine.finish(answer)
  await turn()
}
const kept = async (of: FakeFiles = files): Promise<string[][]> => {
  await turn()
  const reading = storeOf(of)
  await reading.load()
  const list = reading.list()
  if (list.phase !== 'ready') throw new Error(list.phase)
  const chats = await Promise.all(list.chats.map(({ id }) => reading.read(id)))
  return chats.map((chat) =>
    (chat?.exchanges ?? []).flatMap(({ question, answer }) => [question, answerText(answer)]),
  )
}
const shown = (): string[][] => {
  const words = session
    .state()
    .exchanges.flatMap(({ question, answer }) => [question, answerText(answer)])
  return words.length === 0 ? [] : [words]
}
const written = (name: string): number => files.written.filter((one) => one === name).length
const firstEnd = async (): Promise<AnswerEnd | undefined> =>
  (await storeOf(files).read('n1'))?.exchanges[0]?.answer.end
const deleteAll = (): Promise<Removal> => {
  const from = store
  if (from === null) throw new Error('no store')
  return keeper.deleting(from.removeAll)
}

beforeEach(() => {
  engine = new FakeEngine()
  files = new FakeFiles()
  store = storeOf(files)
  let ids = 0
  let talks = 0
  session = createChatSession({
    ai: () => engine,
    languages: () => ['it'],
    now: () => T0,
    home: () => ({ looks: async () => null, answer: async () => false, change: async () => null }),
    newId: () => `talk${(talks += 1)}`,
    usual: () => 'auto',
    service: () => null,
    askHome: async () => false,
    wait: () => new Promise(() => undefined),
    photos: () => ({ gone: async () => [], discard: (of) => void photos.gone.push(...of) }),
  })
  photos = { kept: [], gone: [], refused: [] }
  unkept = []
  const discard = (of: readonly string[]): void => void photos.gone.push(...of)
  keeper = createChatKeeper({
    session,
    store: () => store,
    newId: () => `n${(ids += 1)}`,
    photos: () => ({
      keep: async (of) => {
        if (of.includes('broken')) throw new Error('no')
        const well = of.filter((id) => !photos.refused.includes(id))
        photos.kept.push(...well)
        return well.length === of.length
      },
      discard,
    }),
    notKept: (count) => void unkept.push(count),
  })
})

describe('the chat on the screen is saved', () => {
  it('when a question is sent and when its answer ends, in the same chat; at no piece of text', async () => {
    await ask('Pane?')
    // The app may be closed from here on: what was asked is there, as a stopped one.
    expect(await kept()).toEqual([['Pane?', '']])
    expect(await firstEnd()).toEqual({ kind: 'stopped' })
    const saves = written('c-n1.json')
    expect(saves).toBe(1)
    engine.write('Tre')
    engine.write('Tre ore')
    await turn()
    expect(written('c-n1.json')).toBe(saves)
    engine.finish('Tre ore.')
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
    expect(await firstEnd()).toMatchObject({ kind: 'done' })
    expect(written('c-n1.json')).toBe(saves + 1)
    await talk('E poi?', 'Cuoci.')
    expect(await kept()).toEqual([['Pane?', 'Tre ore.', 'E poi?', 'Cuoci.']])
    expect(keeper.current()).toBe('n1')
  })

  it('when it is left with an answer half written: that one is a stopped one', async () => {
    await talk('Pane?', 'Tre ore.')
    await ask('E poi?')
    session.leave()
    expect(await kept()).toEqual([['Pane?', 'Tre ore.', 'E poi?', '']])
    expect(session.state().exchanges).toEqual([])
  })

  it('an answer asked again does not take the one before from the disk until it comes', async () => {
    await talk('Pane?', 'Tre ore.')
    session.redo()
    await turn()
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
    engine.finish('Due ore.')
    expect(await kept()).toEqual([['Pane?', 'Due ore.']])
  })

  it('a question no engine took is back in the field, and not among the chats', async () => {
    await ask('Pane?')
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud' })
    expect(await kept()).toEqual([])
    expect(session.state().draft).toBe('Pane?')
    await talk('Pane?', 'Tre ore.')
    await ask('E poi?')
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud' })
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
  })

  it('a question handed back whose file could not be deleted is sent again into the same file', async () => {
    await ask('Pane?')
    files.removeFails = true
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud' })
    await turn()
    expect(files.chats()).toEqual(['c-n1.json'])
    // Nothing of it is on the screen: from the list it opens as any other.
    expect(keeper.current()).toBeNull()
    session.send()
    await turn()
    engine.finish('Tre ore.')
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
    expect(files.chats()).toEqual(['c-n1.json'])
  })

  it('a question sent again while the file of the one handed back is deleted is saved', async () => {
    await ask('Pane?')
    let open = (): void => undefined
    files.gate = new Promise((resolve) => (open = resolve))
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud' })
    await turn()
    session.send()
    await turn()
    open()
    expect(await kept()).toEqual([['Pane?', '']])
    engine.finish('Tre ore.')
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
  })

  it('another one begins another file', async () => {
    await talk('Pane?', 'Tre ore.')
    session.renew()
    await talk('Piante?', 'Felci.')
    expect(await kept()).toHaveLength(2)
  })

  it('one opened again goes on in its own file, and is not written for being read', async () => {
    await talk('Pane?', 'Tre ore.')
    session.renew()
    const written = files.written.length
    const chat = await store?.read('n1')
    if (chat === null || chat === undefined) throw new Error('not kept')
    keeper.open('n1', chat)
    await turn()
    expect(files.written).toHaveLength(written)
    await talk('E poi?', 'Cuoci.')
    expect(await kept()).toEqual([['Pane?', 'Tre ore.', 'E poi?', 'Cuoci.']])
  })

  it('opened again it has its name and its model still, also one picked after the last answer', async () => {
    const chosen = { id: 'm1', label: 'Quercia 30' }
    engine.offer([engine.model('m1', 'Quercia 30')])
    await talk('Pane?', 'Tre ore.')
    const { conversation } = session.state()
    session.pick(chosen)
    await turn()
    session.renew()
    expect(session.state().pick).toBeNull()
    const chat = await storeOf(files).read('n1')
    if (chat === null) throw new Error('not kept')
    keeper.open('n1', chat)
    expect(session.state()).toMatchObject({ conversation, pick: chosen })
  })

  it('one kept without a name for its conversation gets the name of its file', async () => {
    await talk('Pane?', 'Tre ore.')
    const chat = await storeOf(files).read('n1')
    if (chat === null) throw new Error('not kept')
    session.renew()
    keeper.open('n1', { ...chat, conversation: null })
    expect(session.state().conversation).toBe('n1')
  })

  it('once there is a store, if there was none yet', async () => {
    store = null
    await talk('Pane?', 'Tre ore.')
    store = storeOf(files)
    keeper.retry()
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
  })
})

describe('a save that fails', () => {
  it('is said, the chat stays, and it is saved once there is room', async () => {
    files.filler = MAX_TOTAL
    await talk('Pane?', 'Tre ore.')
    expect(keeper.problem()).toBe('full')
    expect(session.state().exchanges).toHaveLength(1)
    expect(await kept()).toEqual([])
    files.filler = 0
    store = storeOf(files)
    keeper.retry()
    await keeper.settled()
    expect(keeper.problem()).toBeNull()
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
  })

  it('is said when the question is sent, and not of a chat emptied since', async () => {
    files.filler = MAX_TOTAL
    await ask('Pane?')
    expect(keeper.problem()).toBe('full')
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud' })
    await turn()
    expect(keeper.problem()).toBeNull()
  })

  it('is not said of a question handed back before its save failed', async () => {
    let open = (): void => undefined
    files.gate = new Promise((resolve) => (open = resolve))
    files.refuses = { ok: false, reason: 'disk-full' }
    await ask('Pane?')
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud' })
    await turn()
    open()
    await turn()
    await keeper.settled()
    expect(keeper.problem()).toBeNull()
  })

  it('because the list could not be read is made good when the list is', async () => {
    files.listFails = true
    await talk('Pane?', 'Tre ore.')
    expect(keeper.problem()).toBe('failed')
    files.listFails = false
    await keeper.reload()
    await keeper.settled()
    expect(keeper.problem()).toBeNull()
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
  })

  it('says nothing of the next chat', async () => {
    let open = (): void => undefined
    files.gate = new Promise((resolve) => (open = resolve))
    files.refuses = { ok: false, reason: 'disk-full' }
    await talk('Pane?', 'Tre ore.')
    session.renew()
    open()
    await keeper.settled()
    expect(keeper.problem()).toBeNull()
  })
})

describe('what must not be written', () => {
  it('the chat of a person who is gone, a half-written one and a save on its way included', async () => {
    await talk('Pane?', 'Tre ore.')
    await ask('E poi?')
    const written = files.written.length
    const other = new FakeFiles()
    store = storeOf(other)
    keeper.forget()
    await turn()
    expect(files.written).toHaveLength(written)
    expect(other.written).toEqual([])
    expect(session.state().exchanges).toEqual([])
    // The next person's own is.
    await talk('Piante?', 'Felci.')
    expect(await kept(other)).toEqual([['Piante?', 'Felci.']])
    expect(files.written).toHaveLength(written)
  })

  it('the open chat after it was deleted: the screen is emptied', async () => {
    await talk('Pane?', 'Tre ore.')
    await deleteAll()
    expect(await kept()).toEqual([])
    expect(session.state().exchanges).toEqual([])
    await talk('Piante?', 'Felci.')
    expect(await kept()).toEqual([['Piante?', 'Felci.']])
  })

  it.each([
    ['goes on after it', false],
    ['ends during it', true],
  ])('one deleted while its answer is written, which %s: that stays on the screen alone', async (_name, during) => {
    await ask('Pane?')
    const deleting = deleteAll()
    if (during) engine.finish('Tre ore.')
    await deleting
    if (!during) engine.finish('Tre ore.')
    await turn()
    expect(shown()).toEqual([['Pane?', 'Tre ore.']])
    expect(files.chats()).toEqual([])
    expect(keeper.deleted()).toBe(true)
    expect(keeper.problem()).toBeNull()
    // Left like this it is gone; the person goes on with it, so it is one of theirs again.
    await talk('E poi?', 'Cuoci.')
    expect(keeper.deleted()).toBe(false)
    expect(await kept()).toEqual([['Pane?', 'Tre ore.', 'E poi?', 'Cuoci.']])
    expect(files.chats()).toEqual(['c-n2.json'])
  })

  it.each<[string, () => void, () => void]>([
    [
      'its question is handed back for a consent',
      () => session.type('E poi?'),
      () => engine.fail({ status: 'consent-needed', reach: 'hub-cloud' }),
    ],
    [
      'its question is handed back as too long',
      () => session.type('E poi?'),
      () =>
        engine.fail({
          status: 'too-long',
          limits: { contextTokens: null, maxInputChars: 1, maxOutputChars: 1, maxBatch: 1 },
        }),
    ],
    ['the answer asked again fails', () => session.redo(), () => engine.fail({ status: 'error' })],
    ['the answer asked again is stopped', () => session.redo(), () => session.stop()],
  ])('one being deleted while %s: the one before does not bring it back', async (_name, begin, end) => {
    await talk('Pane?', 'Tre ore.')
    begin()
    session.send()
    await turn()
    let open = (): void => undefined
    files.gate = new Promise((resolve) => (open = resolve))
    const deleting = deleteAll()
    end()
    await turn()
    open()
    await deleting
    await keeper.settled()
    expect(shown()).toEqual([['Pane?', 'Tre ore.']])
    expect(files.chats()).toEqual([])
    expect(keeper.deleted()).toBe(true)
  })

  it('one gone on with while it is being deleted is a new chat', async () => {
    await talk('Pane?', 'Tre ore.')
    let open = (): void => undefined
    files.gate = new Promise((resolve) => (open = resolve))
    const deleting = deleteAll()
    await ask('E poi?')
    open()
    await deleting
    engine.finish('Cuoci.')
    expect(await kept()).toEqual([['Pane?', 'Tre ore.', 'E poi?', 'Cuoci.']])
    expect(files.chats()).toEqual(['c-n2.json'])
  })

  it('one deleted while its answer is written, and then left', async () => {
    await ask('Pane?')
    await deleteAll()
    session.renew()
    await turn()
    expect(files.chats()).toEqual([])
  })

  it.each([
    ['ended', true],
    ['still being written', false],
  ])('a deletion of all does not take a chat that had no room, its answer %s: it is saved now', async (_name, ended) => {
    files.disk.set('c-old.json', 'x'.repeat(MAX_TOTAL))
    await ask('Pane?')
    if (ended) engine.finish('Tre ore.')
    await turn()
    expect(keeper.problem()).toBe('full')
    await deleteAll()
    await keeper.settled()
    expect(shown()).toEqual([['Pane?', ended ? 'Tre ore.' : '']])
    expect(keeper.problem()).toBeNull()
    expect(await kept()).toEqual([['Pane?', ended ? 'Tre ore.' : '']])
    if (!ended) engine.finish('Tre ore.')
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
  })

  it('a deletion that fails leaves the open chat saved, with what was said meanwhile', async () => {
    await talk('Pane?', 'Tre ore.')
    await ask('E poi?')
    files.removeFails = true
    const removing = deleteAll()
    engine.finish('Cuoci.')
    expect(await removing).toEqual({ gone: [], all: false, photos: [] })
    await turn()
    expect(shown()).toEqual([['Pane?', 'Tre ore.', 'E poi?', 'Cuoci.']])
    expect(await kept()).toEqual([['Pane?', 'Tre ore.', 'E poi?', 'Cuoci.']])
  })
})

describe('the photos of a chat', () => {
  const LEAF = { id: 'leaf', width: 4, height: 3 }
  const askWithPhoto = async (): Promise<void> => {
    session.attach([LEAF])
    await ask('Che pianta è?')
    await turn()
  }

  it('are kept once a file names them, and not when it could not be written', async () => {
    files.refuses = { ok: false, reason: 'io-error', message: 'no' }
    await askWithPhoto()
    expect(photos.kept).toEqual([])
    files.refuses = null
    engine.finish('Un basilico.')
    await turn()
    await keeper.settled()
    expect(photos.kept).toEqual(['leaf'])
  })

  it('one that could not be is known, and each save tries again', async () => {
    photos.refused.push('leaf')
    session.attach([
      { ...LEAF, id: 'broken' },
      { ...LEAF, id: 'cat' },
    ])
    await askWithPhoto()
    await keeper.settled()
    expect(photos.kept).toEqual(['cat'])
    expect(keeper.unkept()).toEqual(['broken', 'leaf'])
    expect(unkept).toEqual([2])
    photos.refused.length = 0
    engine.finish('Un basilico.')
    await turn()
    await keeper.settled()
    expect(keeper.unkept()).toEqual(['broken'])
    session.renew()
    expect(keeper.unkept()).toEqual([])
  })

  it('go with it, open on the screen or not', async () => {
    await askWithPhoto()
    engine.finish('Un basilico.')
    await turn()
    await deleteAll()
    expect(photos.gone).toEqual(['leaf'])
    session.attach([{ ...LEAF, id: 'cat' }])
    await talk('E questo?', 'Un gatto.')
    session.renew()
    await deleteAll()
    expect(photos.gone).toEqual(['leaf', 'cat'])
  })

  it('stay while the answer about them is on the screen, and go when that is left', async () => {
    await askWithPhoto()
    await deleteAll()
    expect(keeper.deleted()).toBe(true)
    expect(photos.gone).toEqual([])
    session.renew()
    expect(photos.gone).toEqual(['leaf'])
  })

  it('stay with a message that is handed back', async () => {
    await askWithPhoto()
    engine.fail({ status: 'consent-needed', reach: 'hub-cloud' })
    await turn()
    await keeper.settled()
    expect(files.chats()).toEqual([])
    expect(session.state().photos).toEqual([LEAF])
    expect(photos.gone).toEqual([])
  })
})
