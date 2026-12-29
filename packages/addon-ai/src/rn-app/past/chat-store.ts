/**
 * chat-store — the chats of one person on one hub, as files of the phone (planning#1665). No React.
 *
 * One file per chat, and `index.json`, which only spares reading them all to draw the list: it holds nothing the chat
 * files do not, and is made again from them whenever the two disagree (the app was closed between two writes, or the
 * index is damaged or of another version). They disagree when the size of a file is not the one in the index, so a chat
 * is never written at that size: a space at its end makes the difference. A chat file that cannot be read is counted,
 * left out of the list and left on the disk.
 *
 * Everything runs one at a time: two saves end as the later one, and a save never brings back a chat being deleted.
 * Nothing is ever deleted to make room.
 */
import type { KitFiles, KitFileWriteResult } from '@dominevo/viewer-kit'
import { field, listOf, numberOf, textOf } from '../home-looks.js'
import {
  type ChatWho,
  parseJson,
  type PastChat,
  photosNamedIn,
  readChat,
  readModel,
  titleOf,
  type Unreadable,
  whoAnswered,
  writeChat,
} from './chat-format.js'
import type { ChatModel } from '../chat-pick.js'

const INDEX = 'index.json'
const INDEX_VERSION = 1
const CHAT_FILE = /^c-([a-z0-9-]+)\.json$/
const fileOf = (id: string): string => `c-${id}.json`

/** Kept free for the chats already there to grow, and for the index: no new chat is begun in it. */
export const RESERVED_BYTES = 256 * 1024
const MAX_FILES = 1000

/** One line of the list. */
export interface ChatSummary {
  readonly id: string
  readonly title: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly who: ChatWho | null
  readonly model: ChatModel | null
  readonly messages: number
}

export type ChatList =
  | { readonly phase: 'loading' }
  | { readonly phase: 'failed' }
  | {
      readonly phase: 'ready'
      /** The newest first. */
      readonly chats: readonly ChatSummary[]
      /** Files that are no chat this app can read, now or later: damaged, or of another version. */
      readonly unreadable: number
      /** Files the phone did not give this time: `load` reads them again. */
      readonly unread: number
      /** No new chat is saved until one is deleted. */
      readonly full: boolean
    }

/** `closed`: the person it belonged to is not here any more, or the chat was deleted. */
export type SaveProblem = 'full' | 'too-long' | 'no-space' | 'failed'
export type SaveResult = 'saved' | 'closed' | SaveProblem

type WhyNot = Unreadable | 'unread'
/** What went wrong, without a word of any chat: the name of a file is a random id. */
export type StoreTrouble =
  | { readonly what: 'skipped'; readonly file: string; readonly why: WhyNot }
  | { readonly what: 'index' | 'list' | 'write' | 'remove'; readonly why: string }

export interface Removal {
  /** The ids of the chats that are not there any more. */
  readonly gone: readonly string[]
  /** `false`: some are still there. */
  readonly all: boolean
  /** The ids of the photos the chats named: nothing keeps them any more but the chat on the screen. */
  readonly photos: readonly string[]
}

export type ChatToSave = Pick<PastChat, 'exchanges' | 'model' | 'conversation'>

export interface ChatStore {
  readonly list: () => ChatList
  readonly subscribe: (listener: () => void) => () => void
  /** Reads the list, once; again after it failed, and then only the chats that were not read. */
  readonly load: () => Promise<void>
  /** A chat not there yet is begun, its title the first message. */
  readonly save: (id: string, chat: ChatToSave) => Promise<SaveResult>
  /** `null`: it cannot be read. */
  readonly read: (id: string) => Promise<PastChat | null>
  readonly rename: (id: string, title: string) => Promise<SaveResult>
  /** One that is gone is never written again. */
  readonly remove: (ids: readonly string[]) => Promise<Removal>
  /** All of them, those that cannot be read included. */
  readonly removeAll: () => Promise<Removal>
  /** Nothing is written from now on. */
  readonly close: () => void
}

export interface ChatStoreDeps {
  readonly files: KitFiles
  readonly now: () => number
  readonly trouble: (trouble: StoreTrouble) => void
}

interface Entry extends ChatSummary {
  /** Of its file, as they were when this line was made of it. */
  readonly bytes: number
}

const WHO: ReadonlySet<unknown> = new Set<ChatWho['who']>(['device', 'hub', 'online'])
const isWho = (value: unknown): value is ChatWho['who'] => WHO.has(value)

function readEntry(value: unknown): Entry | null {
  const id = textOf(field(value, 'id'))
  const title = textOf(field(value, 'title'))
  const createdAt = numberOf(field(value, 'createdAt'))
  const updatedAt = numberOf(field(value, 'updatedAt'))
  const messages = numberOf(field(value, 'messages'))
  const bytes = numberOf(field(value, 'bytes'))
  if (id === null || title === null || createdAt === null) return null
  if (updatedAt === null || messages === null || bytes === null) return null
  const said = field(value, 'who')
  const who = field(said, 'who')
  return {
    id,
    title,
    createdAt,
    updatedAt,
    messages,
    bytes,
    who: isWho(who) ? { who, service: textOf(field(said, 'service')) } : null,
    model: readModel(field(value, 'model')),
  }
}

/** Empty for an index that is not there, damaged or of another version: the chat files say it all again. */
function readIndex(text: string): readonly Entry[] {
  const value = parseJson(text)
  if (field(value, 'v') !== INDEX_VERSION) return []
  return listOf(field(value, 'chats'), readEntry) ?? []
}

function entryOf(id: string, chat: PastChat, bytes: number): Entry {
  const { title, createdAt, updatedAt, model, exchanges } = chat
  const messages = exchanges.length
  return { id, title, createdAt, updatedAt, model, who: whoAnswered(exchanges), messages, bytes }
}

type ReadFile =
  | { readonly ok: true; readonly chat: PastChat; readonly bytes: number }
  | { readonly ok: false; readonly why: WhyNot }

/** In UTF-8, as the phone counts it. */
function bytesOf(text: string): number {
  let bytes = text.length
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index)
    // The two halves of a pair are four bytes together.
    if (unit >= 0x80) bytes += unit < 0x800 || (unit >= 0xd800 && unit <= 0xdfff) ? 1 : 2
  }
  return bytes
}

function problemOf(result: Extract<KitFileWriteResult, { ok: false }>): SaveProblem {
  switch (result.reason) {
    case 'quota-exceeded':
    case 'too-many-files':
      return 'full'
    case 'too-large':
      return 'too-long'
    case 'disk-full':
      return 'no-space'
    default:
      return 'failed'
  }
}

export function createChatStore({ files, now, trouble }: ChatStoreDeps): ChatStore {
  const { availability } = files
  const maxBytes = availability.available ? availability.maxTotalBytes : 0
  const listeners = new Set<() => void>()
  let entries: ReadonlyMap<string, Entry> = new Map()
  /** Every file there is, by its name. */
  let sizes: ReadonlyMap<string, number> = new Map()
  /** The files that were not read, by the id in their name. */
  let skipped: ReadonlyMap<string, WhyNot> = new Map()
  /** The sizes in the index on the disk, as far as known. */
  let indexed: ReadonlyMap<string, number> = new Map()
  let deleted: ReadonlySet<string> = new Set()
  let phase: ChatList['phase'] = 'loading'
  /** The phone said so itself, whatever the sum here. */
  let refused = false
  let closed = false
  let shown: ChatList = { phase: 'loading' }
  let tail: Promise<unknown> = Promise.resolve()

  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task, task)
    tail = result.catch(() => undefined)
    return result
  }

  const isFull = (): boolean => {
    const used = [...sizes.values()].reduce((sum, bytes) => sum + bytes, 0)
    // One of the files is the index.
    const count = [...sizes.keys()].filter((name) => name !== INDEX).length
    return refused || used > maxBytes - RESERVED_BYTES || count >= MAX_FILES - 1
  }
  const tell = (): void => {
    const chats = [...entries.values()].toSorted((a, b) => b.updatedAt - a.updatedAt)
    const unread = [...skipped.values()].filter((why) => why === 'unread').length
    const unreadable = skipped.size - unread
    shown = phase === 'ready' ? { phase, chats, unreadable, unread, full: isFull() } : { phase }
    for (const listener of [...listeners]) listener()
  }
  const setSize = (name: string, bytes: number | null): void => {
    const others = [...sizes].filter(([known]) => known !== name)
    sizes = new Map(bytes === null ? others : [...others, [name, bytes]])
  }
  const setEntry = (id: string, entry: Entry | null): void => {
    const others = [...entries].filter(([known]) => known !== id)
    entries = new Map(entry === null ? others : [...others, [id, entry]])
  }

  /** A failure loses nothing: the next start makes the index again. */
  const writeIndex = async (): Promise<void> => {
    const text = JSON.stringify({ v: INDEX_VERSION, chats: [...entries.values()] })
    const written = await files.write(INDEX, text)
    if (!written.ok) {
      trouble({ what: 'index', why: written.reason })
      return
    }
    setSize(INDEX, written.bytes)
    indexed = new Map([...entries].map(([id, { bytes }]) => [id, bytes]))
  }

  const readFile = async (id: string): Promise<ReadFile> => {
    const file = fileOf(id)
    const found = await files.read(file)
    const said = found.ok ? readChat(found.text) : ({ ok: false, why: 'unread' } as const)
    if (said.ok && found.ok) return { ok: true, chat: said.chat, bytes: found.bytes }
    const why = said.ok ? 'unread' : said.why
    trouble({ what: 'skipped', file, why })
    return { ok: false, why }
  }

  const readList = async (): Promise<void> => {
    if (phase === 'ready' || closed) return
    if (phase === 'failed') {
      phase = 'loading'
      tell()
    }
    const found = await files.list()
    if (!found.ok) {
      phase = 'failed'
      trouble({ what: 'list', why: found.reason })
      tell()
      return
    }
    sizes = new Map(found.files.map(({ name, bytes }) => [name, bytes]))
    const index = sizes.has(INDEX) ? await files.read(INDEX) : null
    const known = new Map(
      (index?.ok === true ? readIndex(index.text) : []).map((entry) => [entry.id, entry]),
    )
    indexed = new Map([...known].map(([id, entry]) => [id, entry.bytes]))
    const read: Entry[] = []
    const left = new Map<string, WhyNot>()
    let same = true
    for (const { name, bytes } of found.files) {
      const id = CHAT_FILE.exec(name)?.[1]
      if (id === undefined) continue
      const entry = known.get(id)
      if (entry?.bytes === bytes) {
        read.push(entry)
        continue
      }
      const file = await readFile(id)
      if (!file.ok) {
        left.set(id, file.why)
        continue
      }
      same = false
      read.push(entryOf(id, file.chat, bytes))
    }
    entries = new Map(read.map((entry) => [entry.id, entry]))
    skipped = left
    phase = 'ready'
    if (!closed && (!same || known.size !== read.length)) await writeIndex()
    tell()
  }

  const readUnread = async (): Promise<void> => {
    const ids = [...skipped].flatMap(([id, why]) => (why === 'unread' ? [id] : []))
    if (ids.length === 0 || closed) return
    for (const id of ids) {
      const file = await readFile(id)
      const others = [...skipped].filter(([known]) => known !== id)
      skipped = new Map(file.ok ? others : [...others, [id, file.why]])
      if (file.ok) setEntry(id, entryOf(id, file.chat, file.bytes))
    }
    if (!closed && ids.some((id) => entries.has(id))) await writeIndex()
    tell()
  }

  const write = async (id: string, chat: PastChat): Promise<SaveResult> => {
    const text = writeChat(chat)
    const written = await files.write(
      fileOf(id),
      bytesOf(text) === indexed.get(id) ? `${text} ` : text,
    )
    if (!written.ok) {
      const problem = problemOf(written)
      if (problem === 'full') refused = true
      trouble({ what: 'write', why: written.reason })
      tell()
      return problem
    }
    setSize(fileOf(id), written.bytes)
    setEntry(id, entryOf(id, chat, written.bytes))
    if (!closed) await writeIndex()
    tell()
    return 'saved'
  }

  const removeChats = async (ids: readonly string[]): Promise<Removal> => {
    const gone: string[] = []
    const photos: string[] = []
    let freed = false
    for (const id of ids) {
      const name = fileOf(id)
      if (closed) break
      // One that was never written frees nothing.
      if (sizes.has(name)) {
        const found = await files.read(name)
        const removed = await files.remove(name)
        if (!removed.ok) {
          trouble({ what: 'remove', why: removed.reason })
          continue
        }
        freed = true
        if (found.ok) photos.push(...photosNamedIn(found.text))
        setSize(name, null)
        setEntry(id, null)
        skipped = new Map([...skipped].filter(([known]) => known !== id))
      }
      gone.push(id)
    }
    // A save that waited meanwhile must not write them again.
    deleted = new Set([...deleted, ...gone])
    if (freed) {
      refused = false
      if (!closed) await writeIndex()
      tell()
    }
    return { gone, all: gone.length === ids.length, photos }
  }

  return {
    list: () => shown,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    load: () => serial(() => (phase === 'ready' ? readUnread() : readList())),
    save: (id, { exchanges, model, conversation }) =>
      serial(async () => {
        await readList()
        if (closed || deleted.has(id)) return 'closed'
        if (phase !== 'ready') return 'failed'
        const before = entries.get(id)
        if (before === undefined && isFull()) return 'full'
        const at = now()
        return write(id, {
          title: before?.title ?? titleOf(exchanges[0]?.question ?? ''),
          createdAt: before?.createdAt ?? at,
          updatedAt: at,
          model,
          conversation,
          exchanges,
        })
      }),
    read: (id) =>
      serial(async () => {
        const file = await readFile(id)
        return file.ok ? file.chat : null
      }),
    rename: (id, title) =>
      serial(async () => {
        if (closed || deleted.has(id)) return 'closed'
        const file = await readFile(id)
        return file.ok ? write(id, { ...file.chat, title: titleOf(title) }) : 'failed'
      }),
    remove: (ids) => serial(() => removeChats(ids)),
    removeAll: () =>
      serial(() =>
        removeChats([...sizes.keys()].flatMap((name) => CHAT_FILE.exec(name)?.[1] ?? [])),
      ),
    close: () => {
      closed = true
    },
  }
}
