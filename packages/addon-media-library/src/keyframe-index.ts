/**
 * The keyframes of a film, read from the file's OWN tables (`Cues` in Matroska, `stss` in MP4)
 * instead of a pass over its packets: a few bounded reads, whatever the size of the film.
 *
 * The file is not trusted. Every length it states is checked against the file and against a limit
 * before anything is allocated, every loop ends with the bytes it walks, and a file that cannot be
 * read this way is refused with a reason: it is never answered with half a list.
 */
import { open } from 'node:fs/promises'

export const KEYFRAME_INDEX_LIMITS = {
  /** One table. The largest seen in a film is a few MB. */
  tableBytes: 32 * 1024 * 1024,
  /** Everything read for one file. */
  totalBytes: 64 * 1024 * 1024,
  reads: 4096,
  keyframes: 1_000_000,
} as const

export type KeyframeIndexRefusal =
  /** The file could not be opened or read. */
  | 'unreadable'
  /** Neither Matroska nor MP4. */
  | 'unsupported-container'
  | 'no-video'
  /** A good file that states no keyframe table. */
  | 'no-index'
  /** Its timeline is cut from several pieces of the film. */
  | 'edited-timeline'
  /** A table states what the file cannot hold: cut short, or not what it says it is. */
  | 'damaged'
  | 'too-large'

export interface KeyframeIndex {
  /** Presentation times in the file's own time, ascending. */
  readonly timesSec: readonly number[]
  /** What the tables state; `null` when they do not. */
  readonly durationSec: number | null
  readonly bytesRead: number
}

export type KeyframeIndexResult =
  | { readonly ok: true; readonly index: KeyframeIndex }
  | { readonly ok: false; readonly reason: KeyframeIndexRefusal }

/** Random access to a file; a short answer means the file ended. */
export interface ByteSource {
  readonly size: number
  readonly read: (offset: number, length: number) => Promise<Uint8Array>
}

class Refused extends Error {
  constructor(readonly reason: KeyframeIndexRefusal) {
    super(reason)
  }
}

/** The one door to the file: nothing is asked of it that is outside the file or over a limit. */
class BoundedReader {
  bytesRead = 0
  private reads = 0

  constructor(private readonly source: ByteSource) {}

  get size(): number {
    return this.source.size
  }

  async view(offset: number, length: number): Promise<DataView> {
    if (offset < 0 || length < 0 || offset + length > this.source.size) throw new Refused('damaged')
    this.reads += 1
    this.bytesRead += length
    if (
      length > KEYFRAME_INDEX_LIMITS.tableBytes ||
      this.bytesRead > KEYFRAME_INDEX_LIMITS.totalBytes ||
      this.reads > KEYFRAME_INDEX_LIMITS.reads
    )
      throw new Refused('too-large')
    const bytes = await this.source.read(offset, length)
    if (bytes.length !== length) throw new Refused('damaged')
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
}

interface Tables {
  readonly timesSec: readonly number[]
  readonly durationSec: number | null
}

const EBML_MAGIC = 0x1a45dfa3
const MP4_FIRST_BOXES = ['ftyp', 'moov', 'wide', 'free', 'skip', 'mdat']

export async function readKeyframeIndexFrom(source: ByteSource): Promise<KeyframeIndexResult> {
  const reader = new BoundedReader(source)
  try {
    if (source.size < 8) throw new Refused('unsupported-container')
    const head = await reader.view(0, 8)
    let tables: Tables
    if (head.getUint32(0) === EBML_MAGIC) tables = await readMatroska(reader)
    else if (MP4_FIRST_BOXES.includes(typeAt(head, 4))) tables = await readMp4(reader)
    else throw new Refused('unsupported-container')
    if (tables.timesSec.length === 0) throw new Refused('no-index')
    return { ok: true, index: { ...tables, bytesRead: reader.bytesRead } }
  } catch (error) {
    if (error instanceof Refused) return { ok: false, reason: error.reason }
    return { ok: false, reason: 'unreadable' }
  }
}

export async function readKeyframeIndex(path: string): Promise<KeyframeIndexResult> {
  let file
  try {
    file = await open(path, 'r')
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  try {
    const { size } = await file.stat()
    return await readKeyframeIndexFrom({
      size,
      read: async (offset, length) => {
        const bytes = new Uint8Array(length)
        let done = 0
        while (done < length) {
          const { bytesRead } = await file.read(bytes, done, length - done, offset + done)
          if (bytesRead === 0) break
          done += bytesRead
        }
        return bytes.subarray(0, done)
      },
    })
  } catch {
    return { ok: false, reason: 'unreadable' }
  } finally {
    await file.close()
  }
}

/** Ascending and without repeats; a time that is not a number is a damaged table. */
function ordered(times: number[]): number[] {
  if (times.some((time) => !Number.isFinite(time))) throw new Refused('damaged')
  return times.sort((a, b) => a - b).filter((time, i, all) => i === 0 || time !== all[i - 1])
}

const positive = (value: number): number | null =>
  Number.isFinite(value) && value > 0 ? value : null

// ---- Matroska ---------------------------------------------------------------------------------

const ID = {
  segment: 0x18538067,
  seekHead: 0x114d9b74,
  seek: 0x4dbb,
  seekId: 0x53ab,
  seekPosition: 0x53ac,
  info: 0x1549a966,
  timestampScale: 0x2ad7b1,
  duration: 0x4489,
  tracks: 0x1654ae6b,
  trackEntry: 0xae,
  trackNumber: 0xd7,
  trackType: 0x83,
  cues: 0x1c53bb6b,
  cuePoint: 0xbb,
  cueTime: 0xb3,
  cuePositions: 0xb7,
  cueTrack: 0xf7,
} as const

const VIDEO_TRACK = 1
const DEFAULT_TIMESTAMP_SCALE_NS = 1_000_000
/** The longest an element's id and size can be. */
const ELEMENT_HEADER_BYTES = 12

interface Element {
  readonly id: number
  readonly start: number
  /** `null`: the element does not say where it ends. */
  readonly end: number | null
}

/** The element at `at` of `view`, its positions counted from the start of the view. */
function elementAt(view: DataView, at: number): Element {
  const first = byteAt(view, at)
  const idBytes = Math.clz32(first) - 23
  if (first === 0 || idBytes > 4) throw new Refused('damaged')
  let id = 0
  for (let i = 0; i < idBytes; i += 1) id = id * 256 + byteAt(view, at + i)
  const sizeAt = at + idBytes
  const lead = byteAt(view, sizeAt)
  if (lead === 0) throw new Refused('damaged')
  const sizeBytes = Math.clz32(lead) - 23
  let size = lead & (0xff >> sizeBytes)
  let unknown = size === 0xff >> sizeBytes
  for (let i = 1; i < sizeBytes; i += 1) {
    const next = byteAt(view, sizeAt + i)
    if (next !== 0xff) unknown = false
    size = size * 256 + next
  }
  const start = sizeAt + sizeBytes
  if (!unknown && !Number.isSafeInteger(start + size)) throw new Refused('damaged')
  return { id, start, end: unknown ? null : start + size }
}

function byteAt(view: DataView, at: number): number {
  if (at < 0 || at >= view.byteLength) throw new Refused('damaged')
  return view.getUint8(at)
}

interface Child extends Element {
  readonly end: number
}

/** The elements inside `start..end` of a table held in memory. */
function* childrenOf(view: DataView, start: number, end: number): Generator<Child> {
  let at = start
  while (at < end) {
    const child = elementAt(view, at)
    if (child.end === null || child.end > end) throw new Refused('damaged')
    yield { ...child, end: child.end }
    at = child.end
  }
}

function unsignedOf(view: DataView, element: Child): number {
  if (element.end - element.start > 8) throw new Refused('damaged')
  let value = 0
  for (let at = element.start; at < element.end; at += 1) value = value * 256 + byteAt(view, at)
  return value
}

function floatOf(view: DataView, element: Child): number {
  const length = element.end - element.start
  if (length === 4) return view.getFloat32(element.start)
  if (length === 8) return view.getFloat64(element.start)
  if (length === 0) return 0
  throw new Refused('damaged')
}

/** The header of the element at `at` of the FILE, its positions counted from the start of the file. */
async function fileElement(reader: BoundedReader, at: number): Promise<Element> {
  const length = Math.min(ELEMENT_HEADER_BYTES, reader.size - at)
  if (length <= 0) throw new Refused('damaged')
  const element = elementAt(await reader.view(at, length), 0)
  return {
    id: element.id,
    start: at + element.start,
    end: element.end === null ? null : at + element.end,
  }
}

async function readMatroska(reader: BoundedReader): Promise<Tables> {
  const header = await fileElement(reader, 0)
  if (header.end === null) throw new Refused('damaged')
  const segment = await fileElement(reader, header.end)
  if (segment.id !== ID.segment) throw new Refused('damaged')
  const segmentEnd = Math.min(segment.end ?? reader.size, reader.size)

  const found = new Map<number, Element>()
  const wanted: readonly number[] = [ID.info, ID.tracks, ID.cues]
  const complete = (): boolean => wanted.every((id) => found.has(id))

  // Walk the top level. The table of contents, met first in practice, names where the rest is, so a
  // film whose index sits at the end is not walked cluster by cluster.
  let at = segment.start
  while (at < segmentEnd && !complete()) {
    const element = await fileElement(reader, at)
    if (wanted.includes(element.id)) found.set(element.id, element)
    if (element.id === ID.seekHead) {
      for (const [id, position] of await readSeekHead(reader, element)) {
        if (!wanted.includes(id) || found.has(id)) continue
        const target = await fileElement(reader, segment.start + position)
        // A table of contents that points elsewhere is damaged, not a file without an index.
        if (target.id !== id) throw new Refused('damaged')
        found.set(id, target)
      }
    }
    // An element without an end was written live: what follows it cannot be found.
    if (element.end === null) break
    at = element.end
  }

  const info = await tableOf(reader, found.get(ID.info))
  const tracks = await tableOf(reader, found.get(ID.tracks))
  if (tracks === null) throw new Refused('damaged')
  const track = firstVideoTrack(tracks)
  if (track === null) throw new Refused('no-video')
  const cues = await tableOf(reader, found.get(ID.cues))
  if (cues === null) throw new Refused('no-index')

  let scaleNs = DEFAULT_TIMESTAMP_SCALE_NS
  let duration = 0
  if (info !== null)
    for (const field of childrenOf(info, 0, info.byteLength)) {
      if (field.id === ID.timestampScale) scaleNs = unsignedOf(info, field)
      if (field.id === ID.duration) duration = floatOf(info, field)
    }
  if (scaleNs <= 0) throw new Refused('damaged')
  const toSec = (ticks: number): number => (ticks * scaleNs) / 1e9

  const times: number[] = []
  for (const point of childrenOf(cues, 0, cues.byteLength)) {
    if (point.id !== ID.cuePoint) continue
    let time: number | null = null
    let ofVideo = false
    for (const field of childrenOf(cues, point.start, point.end)) {
      if (field.id === ID.cueTime) time = unsignedOf(cues, field)
      if (field.id !== ID.cuePositions) continue
      for (const position of childrenOf(cues, field.start, field.end))
        if (position.id === ID.cueTrack && unsignedOf(cues, position) === track) ofVideo = true
    }
    if (time === null || !ofVideo) continue
    times.push(toSec(time))
    if (times.length > KEYFRAME_INDEX_LIMITS.keyframes) throw new Refused('too-large')
  }
  return { timesSec: ordered(times), durationSec: positive(toSec(duration)) }
}

async function tableOf(
  reader: BoundedReader,
  element: Element | undefined,
): Promise<DataView | null> {
  if (element === undefined) return null
  if (element.end === null) throw new Refused('damaged')
  return reader.view(element.start, element.end - element.start)
}

async function readSeekHead(
  reader: BoundedReader,
  element: Element,
): Promise<readonly (readonly [number, number])[]> {
  const table = await tableOf(reader, element)
  if (table === null) return []
  const entries: (readonly [number, number])[] = []
  for (const seek of childrenOf(table, 0, table.byteLength)) {
    if (seek.id !== ID.seek) continue
    let id: number | null = null
    let position: number | null = null
    for (const field of childrenOf(table, seek.start, seek.end)) {
      if (field.id === ID.seekId) id = unsignedOf(table, field)
      if (field.id === ID.seekPosition) position = unsignedOf(table, field)
    }
    if (id !== null && position !== null) entries.push([id, position])
  }
  return entries
}

function firstVideoTrack(tracks: DataView): number | null {
  for (const entry of childrenOf(tracks, 0, tracks.byteLength)) {
    if (entry.id !== ID.trackEntry) continue
    let number: number | null = null
    let type = 0
    for (const field of childrenOf(tracks, entry.start, entry.end)) {
      if (field.id === ID.trackNumber) number = unsignedOf(tracks, field)
      if (field.id === ID.trackType) type = unsignedOf(tracks, field)
    }
    if (type === VIDEO_TRACK && number !== null) return number
  }
  return null
}

// ---- MP4 --------------------------------------------------------------------------------------

interface Box {
  readonly type: string
  readonly start: number
  readonly end: number
}

function typeAt(view: DataView, at: number): string {
  return String.fromCharCode(
    view.getUint8(at),
    view.getUint8(at + 1),
    view.getUint8(at + 2),
    view.getUint8(at + 3),
  )
}

/** The boxes of `start..end` of the file. Only their headers are read. */
async function* boxesOf(reader: BoundedReader, start: number, end: number): AsyncGenerator<Box> {
  let at = start
  // Fewer than eight bytes are padding, not a box.
  while (at + 8 <= end) {
    const view = await reader.view(at, Math.min(16, end - at))
    let size = view.getUint32(0)
    let header = 8
    if (size === 1) {
      if (view.byteLength < 16) throw new Refused('damaged')
      size = Number(view.getBigUint64(8))
      header = 16
    } else if (size === 0) size = end - at
    if (size < header || at + size > end) throw new Refused('damaged')
    yield { type: typeAt(view, 4), start: at + header, end: at + size }
    at += size
  }
}

async function boxIn(reader: BoundedReader, parent: Box, type: string): Promise<Box | null> {
  for await (const box of boxesOf(reader, parent.start, parent.end))
    if (box.type === type) return box
  return null
}

const loadBox = (reader: BoundedReader, box: Box): Promise<DataView> =>
  reader.view(box.start, box.end - box.start)

/** A box of the "version, flags, then a counted table" kind, whose count fits what it holds. */
interface CountedTable {
  readonly view: DataView
  readonly version: number
  readonly count: number
}

async function countedTable(
  reader: BoundedReader,
  parent: Box,
  type: string,
  entryBytes: (version: number) => number,
): Promise<CountedTable | null> {
  const box = await boxIn(reader, parent, type)
  if (box === null) return null
  const view = await loadBox(reader, box)
  if (view.byteLength < 8) throw new Refused('damaged')
  const version = view.getUint8(0)
  const count = view.getUint32(4)
  if (8 + count * entryBytes(version) > view.byteLength) throw new Refused('damaged')
  return { view, version, count }
}

/** `timescale` and `duration` of an `mvhd` or `mdhd`. */
async function clockOf(
  reader: BoundedReader,
  parent: Box,
  type: string,
): Promise<{ readonly timescale: number; readonly durationSec: number | null }> {
  const box = await boxIn(reader, parent, type)
  if (box === null) throw new Refused('damaged')
  const view = await loadBox(reader, box)
  const wide = view.byteLength > 0 && view.getUint8(0) === 1
  if (view.byteLength < (wide ? 32 : 20)) throw new Refused('damaged')
  const timescale = view.getUint32(wide ? 20 : 12)
  if (timescale === 0) throw new Refused('damaged')
  const ticks = wide ? Number(view.getBigUint64(24)) : view.getUint32(16)
  // All ones is "not known".
  const known = wide ? ticks < 2 ** 63 : ticks !== 0xffffffff
  return { timescale, durationSec: known ? positive(ticks / timescale) : null }
}

async function readMp4(reader: BoundedReader): Promise<Tables> {
  const moov = await boxIn(reader, { type: 'file', start: 0, end: reader.size }, 'moov')
  if (moov === null) throw new Refused('damaged')
  const movie = await clockOf(reader, moov, 'mvhd')
  for await (const trak of boxesOf(reader, moov.start, moov.end)) {
    if (trak.type !== 'trak') continue
    const mdia = await boxIn(reader, trak, 'mdia')
    if (mdia === null) throw new Refused('damaged')
    const hdlr = await boxIn(reader, mdia, 'hdlr')
    if (hdlr === null || hdlr.end - hdlr.start < 12) throw new Refused('damaged')
    if (typeAt(await reader.view(hdlr.start + 8, 4), 0) !== 'vide') continue
    const media = await clockOf(reader, mdia, 'mdhd')
    const startSec = await editStart(reader, trak, movie.timescale, media.timescale)
    const minf = await boxIn(reader, mdia, 'minf')
    const stbl = minf === null ? null : await boxIn(reader, minf, 'stbl')
    if (stbl === null) throw new Refused('damaged')
    const ticks = await syncSampleTicks(reader, stbl)
    return {
      timesSec: ordered(ticks.map((tick) => tick / media.timescale + startSec)),
      durationSec: movie.durationSec,
    }
  }
  throw new Refused('no-video')
}

/** What the edit list adds to every media time: an empty edit delays the track, the real one trims it. */
async function editStart(
  reader: BoundedReader,
  trak: Box,
  movieScale: number,
  mediaScale: number,
): Promise<number> {
  const edts = await boxIn(reader, trak, 'edts')
  if (edts === null) return 0
  const table = await countedTable(reader, edts, 'elst', (version) => (version === 1 ? 20 : 12))
  if (table === null) return 0
  const { view, version, count } = table
  let delaySec = 0
  let trimSec: number | null = null
  for (let i = 0; i < count; i += 1) {
    const at = 8 + i * (version === 1 ? 20 : 12)
    const length = version === 1 ? Number(view.getBigUint64(at)) : view.getUint32(at)
    const mediaTime = version === 1 ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4)
    if (mediaTime === -1 && trimSec === null) delaySec += length / movieScale
    else if (trimSec === null) trimSec = mediaTime / mediaScale
    else throw new Refused('edited-timeline')
  }
  return delaySec - (trimSec ?? 0)
}

/** The presentation time, in media ticks, of every sample a decoder may start from. */
async function syncSampleTicks(reader: BoundedReader, stbl: Box): Promise<readonly number[]> {
  const durations = await countedTable(reader, stbl, 'stts', () => 8)
  if (durations === null) throw new Refused('damaged')
  const offsets = await countedTable(reader, stbl, 'ctts', () => 8)
  const sync = await countedTable(reader, stbl, 'stss', () => 4)

  const decode = runs(durations)
  const shift = offsets === null ? null : runs(offsets)
  const ticks: number[] = []
  const add = (sample: number): boolean => {
    const at = decode.at(sample)
    if (at === null) return false
    ticks.push(at.before + (sample - at.first) * at.value + (shift?.at(sample)?.value ?? 0))
    if (ticks.length > KEYFRAME_INDEX_LIMITS.keyframes) throw new Refused('too-large')
    return true
  }
  if (sync === null) {
    // No table of keyframes: every sample is one. No samples at all is a film kept in fragments.
    for (let sample = 0; add(sample); sample += 1);
    return ticks
  }
  let last = 0
  for (let i = 0; i < sync.count; i += 1) {
    const number = sync.view.getUint32(8 + i * 4)
    if (number <= last || !add(number - 1)) throw new Refused('damaged')
    last = number
  }
  return ticks
}

interface Run {
  readonly first: number
  /** The sum of `value` over every sample before `first`. */
  readonly before: number
  /** Signed: a composition offset may be negative, and every real duration fits. */
  readonly value: number
}

/** A run-length table (`count`, `value`), asked for ascending samples only. */
function runs(table: CountedTable): { readonly at: (sample: number) => Run | null } {
  let next = 0
  let first = 0
  let before = 0
  let count = 0
  let value = 0
  return {
    at: (sample) => {
      while (sample >= first + count) {
        if (next >= table.count) return null
        first += count
        before += count * value
        count = table.view.getUint32(8 + next * 8)
        value = table.view.getInt32(12 + next * 8)
        next += 1
      }
      return { first, before, value }
    },
  }
}

// ---- Segments ----------------------------------------------------------------------------------

/** A last segment shorter than this joins the one before it. */
const MIN_TAIL_SEC = 1
/** Two clocks round one instant apart by less than this. */
const ROUNDING_SEC = 0.002

/**
 * Where each segment of the playlist starts: at 0, then at the first keyframe at least `minSec`
 * after the start before it. A longer gap between keyframes makes a longer segment.
 */
export function groupSegments(
  keyframesSec: readonly number[],
  durationSec: number,
  minSec: number,
): readonly number[] {
  const starts = [0]
  let last = 0
  for (const time of keyframesSec) {
    if (time - last < minSec - ROUNDING_SEC || durationSec - time < MIN_TAIL_SEC) continue
    starts.push(time)
    last = time
  }
  return starts
}
