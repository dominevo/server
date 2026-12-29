/** The chats on the phone: what is written, in which order, and what a full, damaged or half-written store does. */
import { describe, expect, it } from 'vitest'
import { FakeFiles, MAX_TOTAL } from '../../__tests__/host-stubs/fake-files.js'
import { type ChatStore, createChatStore, type StoreTrouble } from '../chat-store.js'
import { said, T0 } from './fixtures.js'

interface Opened {
  readonly store: ChatStore
  readonly troubles: StoreTrouble[]
}
function open(files: FakeFiles, now = T0): Opened {
  const troubles: StoreTrouble[] = []
  let clock = now
  const store = createChatStore({
    files,
    now: () => (clock += 1),
    trouble: (trouble) => troubles.push(trouble),
  })
  return { store, troubles }
}
const ready = async (store: ChatStore) => {
  await store.load()
  const list = store.list()
  if (list.phase !== 'ready') throw new Error(list.phase)
  return list
}
const titles = async (store: ChatStore): Promise<string[]> =>
  (await ready(store)).chats.map(({ title }) => title)
const chat = (...questions: string[]) => ({
  exchanges: questions.map((words) => said(words)),
  model: null,
  conversation: 'c',
})

describe('saving', () => {
  it('one file per chat; the newest first; there again after the app was closed', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    expect(await store.save('a', chat('Pane'))).toBe('saved')
    expect(await store.save('b', chat('Piante'))).toBe('saved')
    expect(await store.save('a', chat('Pane', 'E poi?'))).toBe('saved')
    expect(files.chats()).toEqual(['c-a.json', 'c-b.json'])
    const later = open(files.reopened()).store
    expect(await titles(later)).toEqual(['Pane', 'Piante'])
    expect((await later.read('a'))?.exchanges).toHaveLength(2)
  })

  it('two at once end as the later one, however slow the first is', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.load()
    let land = (): void => undefined
    files.waits = [new Promise((resolve) => (land = resolve))]
    const saves = [store.save('a', chat('Pane')), store.save('a', chat('Pane', 'E poi?'))]
    await new Promise((resolve) => setTimeout(resolve, 0))
    land()
    expect(await Promise.all(saves)).toEqual(['saved', 'saved'])
    expect((await store.read('a'))?.exchanges).toHaveLength(2)
    expect((await ready(store)).chats).toMatchObject([{ messages: 2 }])
  })

  it('two chats at once are both in the list, also after a restart', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await Promise.all([store.save('a', chat('Pane')), store.save('b', chat('Piante'))])
    expect(await titles(open(files.reopened()).store)).toEqual(['Piante', 'Pane'])
  })

  it('nothing is written for a person who is gone, a save that was waiting included', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.load()
    const waiting = store.save('a', chat('Pane'))
    store.close()
    expect(await waiting).toBe('closed')
    expect(files.written).toEqual([])
  })
})

describe('the app closed in the middle', () => {
  it('after the chat and before the index: the next start has the chat', async () => {
    const files = new FakeFiles()
    files.diesAfter = 1
    void open(files).store.save('a', chat('Pane'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(files.written).toEqual(['c-a.json'])
    const next = files.reopened()
    expect(await titles(open(next).store)).toEqual(['Pane'])
    expect(next.disk.has('index.json')).toBe(true)
  })

  it('the same for a chat gone on with: the list says what the file says', async () => {
    const files = new FakeFiles()
    await open(files).store.save('a', chat('Pane'))
    files.diesAfter = files.written.length + 1
    void open(files, T0 + 100).store.save('a', chat('Pane', 'E poi?'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    const { chats } = await ready(open(files.reopened()).store)
    expect(chats).toMatchObject([{ messages: 2, updatedAt: T0 + 101 }])
  })

  it.each([
    ['once', ['Cane']],
    ['twice, back to the size the index knows', ['Panetto', 'Cane']],
  ])('after another name as long as the first, %s: the list has the new one', async (_n, names) => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Pane', 'Perché 2 € di 🍞?'))
    // The chats are written, the index is not any more.
    const { write } = files
    files.write = (name, text) =>
      name === 'index.json'
        ? Promise.resolve({ ok: false, reason: 'io-error', message: 'no' })
        : write(name, text)
    for (const name of names) await store.rename('a', name)
    const later = open(files.reopened()).store
    expect(await titles(later)).toEqual(['Cane'])
    expect((await later.read('a'))?.title).toBe('Cane')
  })

  it('a chat file that is gone leaves the list', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Pane'))
    await store.save('b', chat('Piante'))
    files.disk.delete('c-a.json')
    expect(await titles(open(files.reopened()).store)).toEqual(['Piante'])
  })
})

describe('a file that cannot be read', () => {
  it.each([
    ['damaged', '{"v":1,', 'damaged'],
    ['of a later app', '{"v":2}', 'other-version'],
  ])('%s: skipped, said to the log by its name alone, and left there', async (_name, text, why) => {
    const files = new FakeFiles()
    await open(files).store.save('a', chat('Pane'))
    files.disk.set('c-b.json', text)
    const { store, troubles } = open(files.reopened())
    expect(await titles(store)).toEqual(['Pane'])
    expect(troubles).toEqual([{ what: 'skipped', file: 'c-b.json', why }])
    await store.save('c', chat('Piante'))
    expect(await store.remove(['a'])).toEqual({ gone: ['a'], all: true, photos: [] })
    const { store: last } = open(files)
    expect(await titles(last)).toEqual(['Pane'])
    expect(files.disk.get('c-b.json')).toBe(text)
  })

  it.each([
    '',
    '[]',
    '{"v":1,"chats":[{}]}',
    '{"v":9,"chats":[]}',
  ])('the index %s is made again from the chats', async (index) => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Pane'))
    await store.rename('a', 'Pane fatto in casa')
    files.disk.set('index.json', index)
    expect(await titles(open(files).store)).toEqual(['Pane fatto in casa'])
  })

  it('an index that agrees spares reading the chats', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Pane'))
    await store.save('b', chat('Piante'))
    const next = files.reopened()
    await ready(open(next).store)
    expect(next.reads).toBe(1)
    expect(next.written).toEqual([])
  })

  it('is counted: one that is damaged for good, one that was not read this time until it is', async () => {
    const files = new FakeFiles()
    await open(files).store.save('a', chat('Pane'))
    await open(files, T0 + 100).store.save('b', chat('Piante'))
    files.disk.set('c-c.json', '{')
    files.disk.delete('index.json')
    const { read } = files
    files.read = (name) =>
      name === 'c-b.json'
        ? Promise.resolve({ ok: false, reason: 'io-error', message: 'no' })
        : read(name)
    const { store } = open(files)
    expect(await ready(store)).toMatchObject({
      chats: [{ title: 'Pane' }],
      unreadable: 1,
      unread: 1,
    })
    files.read = read
    const { reads } = files
    expect(await titles(store)).toEqual(['Piante', 'Pane'])
    expect(await ready(store)).toMatchObject({ unreadable: 1, unread: 0 })
    // Only what was not read is read again.
    expect(files.reads).toBe(reads + 1)
    const later = files.reopened()
    await ready(open(later).store)
    // The index, and the damaged one.
    expect(later.reads).toBe(2)
  })

  it('a list that cannot be read is no empty list, and is read again when asked', async () => {
    const files = new FakeFiles()
    files.listFails = true
    const { store } = open(files)
    await store.load()
    expect(store.list()).toEqual({ phase: 'failed' })
    expect(await store.save('a', chat('Pane'))).toBe('failed')
    expect(files.written).toEqual([])
    files.listFails = false
    expect((await ready(store)).chats).toEqual([])
  })
})

describe('no room', () => {
  it('a new chat is refused, one already there goes on, nothing is deleted; a deletion makes room', async () => {
    const files = new FakeFiles()
    await open(files).store.save('a', chat('Pane'))
    await open(files).store.save('b', chat('Piante'))
    files.filler = MAX_TOTAL - 200 * 1024
    const { store } = open(files)
    expect((await ready(store)).full).toBe(true)
    expect(await store.save('c', chat('Nuova'))).toBe('full')
    expect(await store.save('a', chat('Pane', 'E poi?'))).toBe('saved')
    expect(files.chats()).toEqual(['c-a.json', 'c-b.json'])
    files.filler = 0
    const { store: later } = open(files)
    expect((await ready(later)).full).toBe(false)
  })

  it('the phone says so itself: full, until something is deleted', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Pane'))
    await store.save('b', chat('Piante'))
    files.refuses = { ok: false, reason: 'too-many-files', count: 1000, limit: 1000 }
    expect(await store.save('a', chat('Pane', 'E poi?'))).toBe('full')
    expect((await ready(store)).full).toBe(true)
    files.refuses = null
    // One that was never written makes no room.
    expect(await store.remove(['c'])).toEqual({ gone: ['c'], all: true, photos: [] })
    expect((await ready(store)).full).toBe(true)
    await store.remove(['b'])
    expect((await ready(store)).full).toBe(false)
    expect(await store.save('a', chat('Pane', 'E poi?'))).toBe('saved')
  })

  it('a chat longer than a file keeps what was saved of it', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Pane'))
    expect(await store.save('a', chat('Pane', 'x'.repeat(1024 * 1024)))).toBe('too-long')
    expect((await store.read('a'))?.exchanges).toHaveLength(1)
    expect((await ready(store)).full).toBe(false)
  })

  it('no space on the phone is not a full list of chats', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    files.refuses = { ok: false, reason: 'disk-full' }
    expect(await store.save('a', chat('Pane'))).toBe('no-space')
    expect((await ready(store)).full).toBe(false)
  })
})

describe('the name', () => {
  it('given by the person stays when the chat goes on, and does not move the chat', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Come preparo il pane?'))
    await store.save('b', chat('Piante'))
    expect(await store.rename('a', ' Pane  fatto in casa ')).toBe('saved')
    expect(await titles(store)).toEqual(['Piante', 'Pane fatto in casa'])
    await store.save('a', chat('Come preparo il pane?', 'E poi?'))
    expect(await titles(open(files).store)).toEqual(['Pane fatto in casa', 'Piante'])
  })
})

describe('deleting', () => {
  it('a save on its way does not bring the chat back', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Pane'))
    const removing = store.remove(['a'])
    const late = store.save('a', chat('Pane', 'E poi?'))
    expect(await removing).toEqual({ gone: ['a'], all: true, photos: [] })
    expect(await late).toBe('closed')
    expect(files.chats()).toEqual([])
    expect(await titles(open(files).store)).toEqual([])
  })

  it('one that fails leaves the chat, which can still be saved', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Pane'))
    files.removeFails = true
    expect(await store.remove(['a'])).toEqual({ gone: [], all: false, photos: [] })
    expect(await titles(store)).toEqual(['Pane'])
    expect(await store.save('a', chat('Pane', 'E poi?'))).toBe('saved')
    expect(await store.removeAll()).toEqual({ gone: [], all: false, photos: [] })
  })

  it('all of them: also what this app cannot read', async () => {
    const files = new FakeFiles()
    const { store } = open(files)
    await store.save('a', chat('Pane'))
    files.disk.set('c-b.json', '{"v":2}')
    const { store: next } = open(files)
    await next.load()
    expect(next.list()).toMatchObject({ unreadable: 1 })
    expect(await next.removeAll()).toEqual({ gone: ['a', 'b'], all: true, photos: [] })
    expect(files.chats()).toEqual([])
    expect(next.list()).toMatchObject({ chats: [], unreadable: 0 })
  })
})
