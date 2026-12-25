import type { PlainLogLine } from '@dominevo/viewer-kit'
import { describe, expect, it } from 'vitest'
import type { ByteRange } from '../byte-read.js'
import { TEXT_CHUNK_BYTES, TEXT_KEEP_BYTES } from '../file-limits.js'
import { NetBytesError } from '../net-transfer.js'
import { createTextReader, type LineOps } from '../text-reader.js'
import { heldBytes, type RangeBytes } from '../text-window.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const line = (id: number, text: string): PlainLogLine => ({ id, text })
/** As the kit joins them: the first and the last line are open, and a text that ends a line leaves an empty one. */
const LINES: LineOps = {
  whole: (text) => text.split('\n').map((t, i) => line(i, t)),
  append: (lines, text) => {
    const last = lines.at(-1) ?? line(0, '')
    const [joined = '', ...rest] = text.split('\n')
    const more = rest.map((t, i) => line(last.id + 1 + i, t))
    return [...lines.slice(0, -1), line(last.id, last.text + joined), ...more]
  },
  prepend: (lines, text) => {
    const first = lines[0] ?? line(0, '')
    const pieces = text.split('\n')
    const before = pieces.slice(0, -1).map((t, i) => line(first.id - pieces.length + 1 + i, t))
    return [...before, line(first.id, (pieces.at(-1) ?? '') + first.text), ...lines.slice(1)]
  },
}

/** A file on the machine that a node reads by parts, like the hub's plane. */
function machine(content: () => Uint8Array | Error, parts = true) {
  const asked: ByteRange[] = []
  const read = async (range: ByteRange): Promise<RangeBytes> => {
    asked.push(range)
    const file = content()
    if (file instanceof Error) throw file
    const size = file.length
    if (!parts) {
      return size > TEXT_CHUNK_BYTES
        ? { kind: 'unwanted', size }
        : { kind: 'whole', bytes: file, size }
    }
    const from = 'last' in range ? Math.max(0, size - range.last) : range.from
    if (from >= size) return { kind: 'past-end', size }
    const to = 'to' in range ? range.to + 1 : size
    return { kind: 'part', bytes: file.slice(from, to), from, size }
  }
  return { read, asked }
}

function readerOf(
  read: (range: ByteRange) => Promise<RangeBytes>,
  o: { readonly probe?: boolean; readonly grows?: boolean } = {},
) {
  const failed: (string | null)[] = []
  const reader = createTextReader({
    read,
    lines: LINES,
    probe: o.probe ?? false,
    grows: o.grows ?? true,
    onEarlierFailed: (reason) => failed.push(reason),
  })
  const shown = (): readonly string[] => {
    const state = reader.get()
    const texts = state.phase === 'ready' ? state.lines.map((l) => l.text) : []
    return texts.at(-1) === '' ? texts.slice(0, -1) : texts
  }
  return { reader, shown, failed }
}

describe('opening a text', () => {
  it('shows a small file whole and says that it is UTF-8', async () => {
    const { read } = machine(() => bytes('a\nb\n'))
    const { reader, shown } = readerOf(read)
    expect(reader.get().phase).toBe('loading')
    await reader.load()
    expect(shown()).toEqual(['a', 'b'])
    expect(reader.get()).toMatchObject({ phase: 'ready', utf8: true, window: { from: 0 } })
  })
  it('an empty file is ready with no line, not a failure', async () => {
    const { reader, shown } = readerOf(machine(() => bytes('')).read)
    await reader.load()
    expect(reader.get().phase).toBe('ready')
    expect(shown()).toEqual([])
  })
  it('a file whose name says nothing is decided from its first bytes', async () => {
    const binary = machine(() => new Uint8Array([1, 0, 2]))
    const a = readerOf(binary.read, { probe: true })
    await a.reader.load()
    expect(a.reader.get()).toEqual({ phase: 'none', none: { why: 'binary' } })
    const text = machine(() => bytes('hello\n'))
    const b = readerOf(text.read, { probe: true })
    await b.reader.load()
    expect(b.shown()).toEqual(['hello'])
    // The first bytes were the whole file: it is not read twice.
    expect(text.asked).toHaveLength(1)
  })
  it('a name that promises text over a file that is not says there is nothing to show', async () => {
    const { reader } = readerOf(machine(() => new Uint8Array([0x47, 0, 0xff, 0xfe])).read)
    await reader.load()
    expect(reader.get()).toEqual({ phase: 'none', none: { why: 'binary' } })
  })
  it('a log padded with zero bytes is still a log', async () => {
    const { reader } = readerOf(machine(() => bytes('\0\0\0start\n')).read)
    await reader.load()
    expect(reader.get().phase).toBe('ready')
  })
  it('text that is not UTF-8 is shown, and marked', async () => {
    const { reader } = readerOf(machine(() => new Uint8Array([0x61, 0xe9, 0x0a])).read)
    await reader.load()
    expect(reader.get()).toMatchObject({ phase: 'ready', utf8: false })
  })
  it('a node that only sends whole files: a long one is not shown', async () => {
    const long = new Uint8Array(TEXT_CHUNK_BYTES + 1).fill(0x61)
    const { reader } = readerOf(machine(() => long, false).read)
    await reader.load()
    expect(reader.get()).toEqual({ phase: 'none', none: { why: 'no-parts' } })
  })
  it('a refusal keeps its reason, and a retry reads again', async () => {
    let gone = true
    const { read } = machine(() => (gone ? new NetBytesError('unreachable', 502) : bytes('x\n')))
    const { reader, shown } = readerOf(read)
    await reader.load()
    expect(reader.get()).toEqual({ phase: 'failed', reason: 'unreachable', detail: null })
    gone = false
    await reader.load()
    expect(shown()).toEqual(['x'])
  })
  it('says nothing after it was stopped', async () => {
    const { reader } = readerOf(machine(() => bytes('x\n')).read)
    const loading = reader.load()
    reader.stop()
    await loading
    expect(reader.get().phase).toBe('loading')
  })
})

describe('following', () => {
  it('adds only what came, and an unchanged file changes nothing', async () => {
    let file = 'a\n'
    const { read, asked } = machine(() => bytes(file))
    const { reader, shown } = readerOf(read)
    await reader.load()
    const before = reader.get()
    expect(await reader.poll()).toBe(true)
    expect(reader.get()).toBe(before)
    file = 'a\nb\n'
    await reader.poll()
    expect(shown()).toEqual(['a', 'b'])
    expect(asked.at(-1)).toMatchObject({ from: 2 })
    expect(reader.get()).toMatchObject({ run: 1, restarted: false })
  })
  it('a file that got shorter is read again and says so', async () => {
    let file = 'old one\nold two\n'
    const { reader, shown } = readerOf(machine(() => bytes(file)).read)
    await reader.load()
    file = 'new\n'
    await reader.poll()
    expect(shown()).toEqual(['new'])
    expect(reader.get()).toMatchObject({ run: 2, restarted: true })
  })
  it('a log with no line break at all is held up to the limit, text and bytes alike', async () => {
    const step = 'x'.repeat(TEXT_CHUNK_BYTES - 1) + '\r'
    let file = step
    const { reader } = readerOf(machine(() => bytes(file)).read)
    await reader.load()
    for (let i = 0; i < 7; i += 1) {
      file += step
      await reader.poll()
    }
    const state = reader.get()
    if (state.phase !== 'ready') throw new Error(state.phase)
    expect(heldBytes(state.window)).toBeLessThanOrEqual(TEXT_KEEP_BYTES)
    expect(state.window.to).toBe(file.length)
    expect(state.lines.map((l) => l.text).join('\n').length).toBe(heldBytes(state.window))
  })
  it('one question at a time: a second one while the first is awaited reads nothing', async () => {
    const { read, asked } = machine(() => bytes('a\n'))
    const { reader } = readerOf(read)
    await reader.load()
    const before = asked.length
    await Promise.all([reader.poll(), reader.poll()])
    expect(asked).toHaveLength(before + 1)
  })
  it('a read that fails keeps the text, says so, and recovers', async () => {
    let down = false
    const { read } = machine(() => (down ? new NetBytesError('network', 0) : bytes('a\n')))
    const { reader, shown } = readerOf(read)
    await reader.load()
    down = true
    expect(await reader.poll()).toBe(false)
    expect(shown()).toEqual(['a'])
    expect(reader.get()).toMatchObject({ stalled: true })
    down = false
    expect(await reader.poll()).toBe(true)
    expect(reader.get()).toMatchObject({ stalled: false })
  })
})

describe('earlier lines', () => {
  const row = `${'x'.repeat(99)}\n`
  const long = bytes(row.repeat(Math.ceil((TEXT_CHUNK_BYTES * 1.5) / row.length)))
  it('opens at the end, then puts the piece before in front of it', async () => {
    const { reader, shown } = readerOf(machine(() => long).read)
    await reader.load()
    const atFirst = shown().length
    expect(reader.get()).toMatchObject({ utf8: null })
    await reader.loadEarlier()
    expect(shown().length).toBe(long.length / row.length)
    expect(shown().length).toBeGreaterThan(atFirst)
    expect(reader.get()).toMatchObject({ window: { from: 0 }, loadingEarlier: false })
  })
  it('one that does not come is told, and the text stays', async () => {
    let down = false
    const { read } = machine(() => (down ? new NetBytesError('unreachable', 502) : long))
    const { reader, shown, failed } = readerOf(read)
    await reader.load()
    const before = shown().length
    down = true
    await reader.loadEarlier()
    expect(failed).toEqual(['unreachable'])
    expect(shown().length).toBe(before)
    expect(reader.get()).toMatchObject({ loadingEarlier: false })
  })
})
