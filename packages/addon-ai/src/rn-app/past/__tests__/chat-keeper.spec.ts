/** When the chat on the screen is written down, and when it must not be. */
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeEngine } from '../../__tests__/host-stubs/fake-engine.js'
import { FakeFiles, MAX_TOTAL } from '../../__tests__/host-stubs/fake-files.js'
import { answerText } from '../../chat-model.js'
import { type ChatSession, createChatSession } from '../../chat-session.js'
import { type ChatKeeper, createChatKeeper } from '../chat-keeper.js'
import { type ChatStore, createChatStore } from '../chat-store.js'
import { T0 } from './fixtures.js'

let engine: FakeEngine
let files: FakeFiles
let store: ChatStore | null
let session: ChatSession
let keeper: ChatKeeper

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

beforeEach(() => {
  engine = new FakeEngine()
  files = new FakeFiles()
  store = storeOf(files)
  let ids = 0
  session = createChatSession({
    ai: () => engine,
    languages: () => ['it'],
    now: () => T0,
    home: () => ({ looks: async () => null, answer: async () => false, change: async () => null }),
    service: () => null,
    askHome: async () => false,
    wait: () => new Promise(() => undefined),
  })
  keeper = createChatKeeper({ session, store: () => store, newId: () => `n${(ids += 1)}` })
})

describe('the chat on the screen is saved', () => {
  it('after each answer, in the same chat; never while one is being written', async () => {
    await ask('Pane?')
    expect(await kept()).toEqual([])
    engine.finish('Tre ore.')
    expect(await kept()).toEqual([['Pane?', 'Tre ore.']])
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

  it('the open chat after it was deleted, an answer still being written included', async () => {
    await talk('Pane?', 'Tre ore.')
    await ask('E poi?')
    await store?.remove(['n1'])
    keeper.drop()
    expect(await kept()).toEqual([])
    expect(session.state().exchanges).toEqual([])
    await talk('Piante?', 'Felci.')
    expect(await kept()).toEqual([['Piante?', 'Felci.']])
  })

  it('a deletion that fails leaves the open chat saved, with what was said meanwhile', async () => {
    await talk('Pane?', 'Tre ore.')
    await ask('E poi?')
    files.removeFails = true
    const removing = store?.remove(['n1'])
    engine.finish('Cuoci.')
    expect(await removing).toEqual([])
    await turn()
    keeper.retry()
    expect(await kept()).toEqual([['Pane?', 'Tre ore.', 'E poi?', 'Cuoci.']])
  })
})
