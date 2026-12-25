/**
 * text-window — the part of a text file that is open, in bytes. A file is read in pieces: its end first when it is
 * long, then earlier pieces on request, then what it gains while it is followed. A piece is cut anywhere, so the
 * window starts at a whole line and holds back the bytes of a character whose other half has not come. Every step
 * returns the text to add; the kit turns that text into lines.
 */
import { TEXT_CHUNK_BYTES, TEXT_KEEP_BYTES, TEXT_TRIM_TO_BYTES } from './file-limits.js'

export interface TextWindow {
  /** The file's offset of the first byte held. */
  readonly from: number
  /** The offset after the last byte held: where the next read starts. */
  readonly to: number
  /** The file's size as last told. */
  readonly size: number
  readonly chunks: readonly Uint8Array[]
  /** The first bytes of a character whose rest has not come: held (counted in `to`), not drawn. */
  readonly waiting: Uint8Array
}

export interface TextStep {
  readonly window: TextWindow
  readonly text: string
}

export interface ReadPiece {
  readonly bytes: Uint8Array
  readonly from: number
  readonly size: number
}

const LINE_BREAK = 0x0a
const NOTHING = new Uint8Array()

const decode = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes)
const isContinuation = (byte: number): boolean => (byte & 0xc0) === 0x80

function joined(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b
  const both = new Uint8Array(a.length + b.length)
  both.set(a, 0)
  both.set(b, a.length)
  return both
}

/** How many bytes a character that starts with `lead` has; 1 for anything that starts none. */
function charLength(lead: number): number {
  if (lead >= 0xf0 && lead < 0xf8) return 4
  if (lead >= 0xe0 && lead < 0xf0) return 3
  return lead >= 0xc0 && lead < 0xe0 ? 2 : 1
}

/** Where a character that the end cuts in two starts; the length when none is cut. */
function wholeUntil(bytes: Uint8Array): number {
  for (let back = 1; back <= Math.min(3, bytes.length); back += 1) {
    const at = bytes.length - back
    const byte = bytes[at] ?? 0
    if (!isContinuation(byte)) return charLength(byte) > back ? at : bytes.length
  }
  return bytes.length
}

/** Where the first whole line of a piece cut anywhere starts; with no line break, its first whole character. */
function wholeFrom(bytes: Uint8Array): number {
  const lineBreak = bytes.indexOf(LINE_BREAK)
  if (lineBreak !== -1 && lineBreak + 1 < bytes.length) return lineBreak + 1
  let at = 0
  while (at < bytes.length && isContinuation(bytes[at] ?? 0)) at += 1
  return at
}

/** The first piece read. `grows`: more may come after it, so half a character at its end waits. */
export function openWindow(piece: ReadPiece, grows: boolean): TextStep {
  const skip = piece.from === 0 ? 0 : wholeFrom(piece.bytes)
  const bytes = piece.bytes.subarray(skip)
  const end = grows ? wholeUntil(bytes) : bytes.length
  return {
    window: {
      from: piece.from + skip,
      to: piece.from + piece.bytes.length,
      size: Math.max(piece.size, piece.from + piece.bytes.length),
      chunks: [bytes],
      waiting: bytes.slice(end),
    },
    text: decode(bytes.subarray(0, end)),
  }
}

/** What the file gained after the window's end. */
export function appendBytes(window: TextWindow, bytes: Uint8Array, size: number): TextStep {
  const fresh = joined(window.waiting, bytes)
  const end = wholeUntil(fresh)
  const to = window.to + bytes.length
  return {
    window: {
      ...window,
      to,
      size: Math.max(size, to),
      chunks: [...window.chunks, bytes],
      waiting: fresh.slice(end),
    },
    text: decode(fresh.subarray(0, end)),
  }
}

/** The piece that ends where the window begins. */
export function prependBytes(
  window: TextWindow,
  piece: Pick<ReadPiece, 'bytes' | 'from'>,
): TextStep {
  const skip = piece.from === 0 ? 0 : wholeFrom(piece.bytes)
  const bytes = piece.bytes.subarray(skip)
  return {
    window: { ...window, from: piece.from + skip, chunks: [bytes, ...window.chunks] },
    text: decode(bytes),
  }
}

export const heldBytes = (window: TextWindow): number =>
  window.chunks.reduce((sum, chunk) => sum + chunk.length, 0)

/** The offsets (both included) of the piece before the window; `null` when the file starts in it. */
export function earlierRange(
  window: TextWindow,
): { readonly from: number; readonly to: number } | null {
  if (window.from === 0) return null
  return { from: Math.max(0, window.from - TEXT_CHUNK_BYTES), to: window.from - 1 }
}

/** The offsets to ask for what the file gained: a piece at a time, whatever it gained. */
export function laterRange(window: TextWindow): { readonly from: number; readonly to: number } {
  return { from: window.to, to: window.to + TEXT_CHUNK_BYTES - 1 }
}

/** There are lines before the window and room to hold them. */
export function canLoadEarlier(window: TextWindow): boolean {
  return window.from > 0 && heldBytes(window) + TEXT_CHUNK_BYTES <= TEXT_KEEP_BYTES
}

export interface TrimmedWindow {
  readonly window: TextWindow
  /** How many lines left the top. */
  readonly lines: number
  /** What is left of the first line that stays, when it was cut too; `null` when it is whole. */
  readonly head: string | null
}

/** The most bytes that can follow a character's first one. */
const CONTINUATIONS = 3

/**
 * Cuts a line that alone is longer than the limit: progress written with carriage returns, or one endless record.
 * Nothing after the cut ends a line, except perhaps the last byte.
 */
function cutInLine(window: TextWindow, atLeast: number, lines: number): TrimmedWindow {
  const held = window.chunks.reduce(joined, NOTHING)
  let at = atLeast
  while (at < atLeast + CONTINUATIONS && isContinuation(held[at] ?? 0)) at += 1
  const kept = held.slice(at)
  const lineBreak = kept.indexOf(LINE_BREAK)
  const end = lineBreak === -1 ? kept.length - window.waiting.length : lineBreak
  return {
    lines,
    head: decode(kept.subarray(0, end)),
    window: { ...window, from: window.from + at, chunks: [kept] },
  }
}

/**
 * Lets go of the start of a window that grew past `keep`, down to about `to`: whole lines, and part of one only when
 * no line ends after that. `null`: within the limit.
 */
export function trimWindow(
  window: TextWindow,
  limit: { readonly keep: number; readonly to: number } = {
    keep: TEXT_KEEP_BYTES,
    to: TEXT_TRIM_TO_BYTES,
  },
): TrimmedWindow | null {
  const held = heldBytes(window)
  if (held <= limit.keep) return null
  const atLeast = held - limit.to
  let lines = 0
  /** The lines that end before the cut. */
  let before = 0
  let passed = 0
  for (const [index, chunk] of window.chunks.entries()) {
    for (let at = chunk.indexOf(LINE_BREAK); at !== -1; at = chunk.indexOf(LINE_BREAK, at + 1)) {
      lines += 1
      const dropped = passed + at + 1
      if (dropped <= atLeast) before = lines
      if (dropped < atLeast) continue
      if (dropped === held) return cutInLine(window, atLeast, before)
      const chunks = [chunk.slice(at + 1), ...window.chunks.slice(index + 1)]
      return { lines, head: null, window: { ...window, from: window.from + dropped, chunks } }
    }
    passed += chunk.length
  }
  return cutInLine(window, atLeast, before)
}

/** What the plane answered a read of a part (`byte-read`), without its refusals. */
export type RangeBytes =
  | {
      readonly kind: 'part'
      readonly bytes: Uint8Array
      readonly from: number
      readonly size: number
    }
  | { readonly kind: 'whole'; readonly bytes: Uint8Array; readonly size: number }
  /** The whole file was coming and was not wanted. */
  | { readonly kind: 'unwanted'; readonly size: number | null }
  | { readonly kind: 'past-end'; readonly size: number }

export type FollowStep =
  | { readonly kind: 'more'; readonly bytes: Uint8Array; readonly size: number }
  | { readonly kind: 'same' }
  /** Read the end again: the file got shorter, or gained more than the app would hold. */
  | { readonly kind: 'restart'; readonly shorter: boolean }
  /** The answer does not continue the window: it cannot be followed. */
  | { readonly kind: 'lost' }

/** What the answer to "the bytes from the window's end on" means. */
export function followStep(window: TextWindow, answer: RangeBytes): FollowStep {
  switch (answer.kind) {
    case 'part':
      if (answer.from !== window.to) return { kind: 'lost' }
      return answer.size - window.to > TEXT_KEEP_BYTES
        ? { kind: 'restart', shorter: false }
        : { kind: 'more', bytes: answer.bytes, size: answer.size }
    case 'past-end':
      return answer.size < window.to ? { kind: 'restart', shorter: true } : { kind: 'same' }
    case 'whole': {
      if (answer.size < window.to) return { kind: 'restart', shorter: true }
      if (answer.size === window.to) return { kind: 'same' }
      return { kind: 'more', bytes: answer.bytes.slice(window.to), size: answer.size }
    }
    case 'unwanted':
      return { kind: 'lost' }
  }
}

/** The lowest and highest second byte after a lead: what keeps out overlong forms, surrogates and past U+10FFFF. */
function secondByte(lead: number): readonly [number, number] {
  if (lead === 0xe0) return [0xa0, 0xbf]
  if (lead === 0xed) return [0x80, 0x9f]
  if (lead === 0xf0) return [0x90, 0xbf]
  return lead === 0xf4 ? [0x80, 0x8f] : [0x80, 0xbf]
}

/**
 * The bytes are valid UTF-8 from the first to the last: only such a text can be edited without damage. Checked here,
 * byte by byte: `TextDecoder`'s `fatal` is an optional part of the phone's engine, and one that ignored it would let a
 * damaged text through.
 */
export function isUtf8(chunks: readonly Uint8Array[]): boolean {
  let missing = 0
  let low = 0x80
  let high = 0xbf
  for (const chunk of chunks) {
    for (const byte of chunk) {
      if (missing > 0) {
        if (byte < low || byte > high) return false
        missing -= 1
        low = 0x80
        high = 0xbf
      } else if (byte >= 0x80) {
        if (byte < 0xc2 || byte > 0xf4) return false
        missing = charLength(byte) - 1
        ;[low, high] = secondByte(byte)
      }
    }
  }
  return missing === 0
}
