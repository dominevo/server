/**
 * The kit's file store in memory, one directory per hub and person, with what a phone can do to it: no room, a write
 * that fails, a write that waits, an app that is closed between two writes.
 */
import type { KitFileFailure, KitFiles, KitFileWriteResult } from '@dominevo/viewer-kit'

export const MAX_TOTAL = 20 * 1024 * 1024
const MAX_FILE = 1024 * 1024

export class FakeFiles implements KitFiles {
  readonly availability = {
    available: true,
    maxFileBytes: MAX_FILE,
    maxTotalBytes: MAX_TOTAL,
  } as const
  readonly disk = new Map<string, string>()
  /** The names, in the order they were written. */
  readonly written: string[] = []
  reads = 0
  /** Bytes of other files, as far as the quota goes. */
  filler = 0
  /** What every write answers instead. */
  refuses: KitFileFailure | null = null
  listFails = false
  removeFails = false
  /** The app is closed: after so many writes nothing happens any more. */
  diesAfter = Number.POSITIVE_INFINITY
  /** Each write waits for it. */
  gate: Promise<void> = Promise.resolve()

  /** The next writes wait for these, one each. */
  waits: Promise<void>[] = []

  private size(text: string): number {
    return new TextEncoder().encode(text).length
  }
  private used(but: string): number {
    const sizes = [...this.disk].map(([name, text]) => (name === but ? 0 : this.size(text)))
    return sizes.reduce((sum, bytes) => sum + bytes, this.filler)
  }

  write = async (name: string, text: string): Promise<KitFileWriteResult> => {
    await Promise.all([this.gate, this.waits.shift()])
    if (this.written.length >= this.diesAfter) return new Promise(() => undefined)
    if (this.refuses !== null) return this.refuses
    const bytes = this.size(text)
    if (bytes > MAX_FILE) return { ok: false, reason: 'too-large', bytes, limitBytes: MAX_FILE }
    const usedBytes = this.used(name)
    if (usedBytes + bytes > MAX_TOTAL)
      return { ok: false, reason: 'quota-exceeded', bytes, usedBytes, limitBytes: MAX_TOTAL }
    this.disk.set(name, text)
    this.written.push(name)
    return { ok: true, bytes }
  }
  read: KitFiles['read'] = async (name) => {
    this.reads += 1
    const text = this.disk.get(name)
    if (text === undefined) return { ok: false, reason: 'not-found' }
    return { ok: true, text, bytes: this.size(text) }
  }
  remove: KitFiles['remove'] = async (name) => {
    await this.gate
    if (this.removeFails) return { ok: false, reason: 'io-error', message: 'no' }
    return { ok: true, existed: this.disk.delete(name) }
  }
  list: KitFiles['list'] = async () => {
    if (this.listFails) return { ok: false, reason: 'io-error', message: 'no' }
    const files = [...this.disk].map(([name, text]) => ({ name, bytes: this.size(text) }))
    if (this.filler > 0) files.push({ name: 'filler', bytes: this.filler })
    return { ok: true, files: files.toSorted((a, b) => (a.name < b.name ? -1 : 1)) }
  }
  usage: KitFiles['usage'] = async () => ({
    ok: true,
    usedBytes: this.used(''),
    limitBytes: MAX_TOTAL,
  })

  /** The files of the chats, without the index. */
  chats(): string[] {
    return [...this.disk.keys()].filter((name) => name !== 'index.json').toSorted()
  }
  /** The same phone after the app was opened again. */
  reopened(): FakeFiles {
    const next = new FakeFiles()
    for (const [name, text] of this.disk) next.disk.set(name, text)
    next.filler = this.filler
    return next
  }
}
