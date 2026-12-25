import { describe, expect, it, vi } from 'vitest'
import {
  appendBytes,
  canLoadEarlier,
  earlierRange,
  followStep,
  isUtf8,
  laterRange,
  heldBytes,
  openWindow,
  prependBytes,
  trimWindow,
} from '../text-window.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const concat = (...parts: readonly Uint8Array[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((p) => [...p]))

describe('the part of a file that is open', () => {
  it('a whole file is shown from its first byte', () => {
    const { window, text } = openWindow({ bytes: bytes('a\nb\n'), from: 0, size: 4 }, false)
    expect(text).toBe('a\nb\n')
    expect(window).toMatchObject({ from: 0, to: 4, size: 4 })
  })
  it('a part that starts inside a line starts at the next one, and remembers where', () => {
    const { window, text } = openWindow(
      { bytes: bytes('lf\nwhole\n'), from: 100, size: 109 },
      false,
    )
    expect(text).toBe('whole\n')
    expect(window).toMatchObject({ from: 103, to: 109 })
  })
  it('a part with no line break at all is shown from its first whole character', () => {
    const cut = bytes('èabc').slice(1)
    const { window, text } = openWindow({ bytes: cut, from: 50, size: 54 }, false)
    expect(text).toBe('abc')
    expect(window.from).toBe(51)
  })
  it('a character cut by the end waits for its other half, and is drawn once', () => {
    const euro = bytes('€')
    const opened = openWindow(
      { bytes: concat(bytes('x'), euro.slice(0, 2)), from: 0, size: 3 },
      true,
    )
    expect(opened.text).toBe('x')
    expect(opened.window.to).toBe(3)
    const more = appendBytes(opened.window, concat(euro.slice(2), bytes('y')), 5)
    expect(more.text).toBe('€y')
    expect(more.window.to).toBe(5)
  })
  it('a file that does not grow shows its last byte whatever it is', () => {
    const { text } = openWindow({ bytes: new Uint8Array([0x61, 0xe9]), from: 0, size: 2 }, false)
    expect(text).toBe('a\ufffd')
  })
})

describe('earlier lines', () => {
  const start = openWindow(
    { bytes: bytes('x\nlast\n'), from: 3_000_000, size: 3_000_007 },
    true,
  ).window
  it('asks for the megabyte that ends where the part begins', () => {
    expect(earlierRange(start)).toEqual({ from: 3_000_002 - 1_048_576, to: 3_000_001 })
  })
  it('near the start of the file asks for what there is, and for nothing at the start', () => {
    const near = { ...start, from: 10 }
    expect(earlierRange(near)).toEqual({ from: 0, to: 9 })
    expect(earlierRange({ ...start, from: 0 })).toBeNull()
  })
  it('goes in front, from its first whole line', () => {
    const got = prependBytes({ ...start, from: 20 }, { bytes: bytes('cut\none\ntwo\n'), from: 8 })
    expect(got.text).toBe('one\ntwo\n')
    expect(got.window.from).toBe(12)
  })
  it('stops when about five megabytes are held', () => {
    expect(canLoadEarlier(start)).toBe(true)
    expect(canLoadEarlier({ ...start, from: 0 })).toBe(false)
    const full = { ...start, chunks: [new Uint8Array(5 * 1_048_576)] }
    expect(canLoadEarlier(full)).toBe(false)
  })
})

describe('a log that keeps growing', () => {
  it('lets go of its first lines, whole, and says how many', () => {
    const { window } = openWindow({ bytes: bytes('aa\nbb\ncc\ndd\n'), from: 0, size: 12 }, true)
    const cut = trimWindow(window, { keep: 10, to: 7 })
    expect(cut).not.toBeNull()
    expect(cut?.lines).toBe(2)
    expect(cut?.window.from).toBe(6)
    expect(new TextDecoder().decode(concat(...(cut?.window.chunks ?? [])))).toBe('cc\ndd\n')
  })
  it('keeps everything within the limit', () => {
    const { window } = openWindow({ bytes: bytes('aa\nbb\n'), from: 0, size: 6 }, true)
    expect(trimWindow(window, { keep: 10, to: 7 })).toBeNull()
  })
  it('a line longer than the limit is cut itself, between two characters', () => {
    const one = openWindow({ bytes: bytes('aaaaèbbbbbb'), from: 0, size: 12 }, true).window
    const cut = trimWindow(one, { keep: 10, to: 7 })
    expect(cut).toMatchObject({ lines: 0, head: 'bbbbbb', window: { from: 6, to: 12 } })
  })
  it('progress written with carriage returns only stays within the limit', () => {
    let window = openWindow({ bytes: bytes('start\n10%\r'), from: 0, size: 10 }, true).window
    for (let i = 0; i < 200; i += 1) {
      window = appendBytes(window, bytes('20%\r'), window.to + 4).window
      window = trimWindow(window, { keep: 40, to: 30 })?.window ?? window
      expect(heldBytes(window)).toBeLessThanOrEqual(40)
    }
    expect(window.to).toBe(10 + 200 * 4)
  })
  it('a long line whose break has just come is cut, and its break kept', () => {
    const { window } = openWindow({ bytes: bytes('a\nbbbbbbbbbbb\n'), from: 0, size: 14 }, true)
    expect(trimWindow(window, { keep: 10, to: 7 })).toMatchObject({
      lines: 1,
      head: 'bbbbbb',
      window: { from: 7 },
    })
  })
  it('counts lines across the pieces it arrived in', () => {
    const a = openWindow({ bytes: bytes('aa\nb'), from: 0, size: 4 }, true).window
    const b = appendBytes(a, bytes('b\ncc\ndd\n'), 12).window
    expect(trimWindow(b, { keep: 10, to: 7 })).toMatchObject({ lines: 2, window: { from: 6 } })
  })
})

describe('what an answer means while following', () => {
  const held = openWindow({ bytes: bytes('abc\n'), from: 0, size: 4 }, true).window
  it('the new bytes are added', () => {
    expect(followStep(held, { kind: 'part', bytes: bytes('d\n'), from: 4, size: 6 })).toMatchObject(
      {
        kind: 'more',
        size: 6,
      },
    )
  })
  it('past the end with the same size is nothing new', () => {
    expect(followStep(held, { kind: 'past-end', size: 4 })).toEqual({ kind: 'same' })
  })
  it('past the end with a smaller size is a file that started again', () => {
    expect(followStep(held, { kind: 'past-end', size: 1 })).toEqual({
      kind: 'restart',
      shorter: true,
    })
    expect(followStep(held, { kind: 'past-end', size: 0 })).toEqual({
      kind: 'restart',
      shorter: true,
    })
  })
  it('a whole file from a node with no ranges gives only its new end', () => {
    const step = followStep(held, { kind: 'whole', bytes: bytes('abc\nd\n'), size: 6 })
    expect(step.kind === 'more' ? new TextDecoder().decode(step.bytes) : step.kind).toBe('d\n')
    expect(followStep(held, { kind: 'whole', bytes: bytes('abc\n'), size: 4 })).toEqual({
      kind: 'same',
    })
    expect(followStep(held, { kind: 'whole', bytes: bytes('a'), size: 1 })).toEqual({
      kind: 'restart',
      shorter: true,
    })
  })
  it('a file that gained more than the app holds is read again from its end', () => {
    const size = 4 + 5 * 1_048_576 + 1
    expect(followStep(held, { kind: 'part', bytes: bytes('d'), from: 4, size })).toEqual({
      kind: 'restart',
      shorter: false,
    })
    expect(laterRange(held)).toEqual({ from: 4, to: 4 + 1_048_576 - 1 })
  })
  it('a part that starts elsewhere, or a whole file nobody wanted, cannot be followed', () => {
    expect(followStep(held, { kind: 'part', bytes: bytes('d'), from: 2, size: 6 })).toEqual({
      kind: 'lost',
    })
    expect(followStep(held, { kind: 'unwanted', size: 900 })).toEqual({ kind: 'lost' })
  })
})

describe('UTF-8 or not', () => {
  it('tells a Latin-1 text apart', () => {
    expect(isUtf8([bytes('perché')])).toBe(true)
    expect(isUtf8([new Uint8Array([0x61, 0xe9, 0x0a])])).toBe(false)
  })
  it('agrees with the platform on every pair of bytes and on the ends of each range', () => {
    const agrees = (raw: Uint8Array): void => {
      let valid = true
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(raw)
      } catch {
        valid = false
      }
      if (isUtf8([raw]) !== valid) throw new Error(`differs on ${[...raw].join(' ')}`)
    }
    for (let a = 0; a < 256; a += 1)
      for (let b = 0; b < 256; b += 1) {
        agrees(new Uint8Array([a, b]))
        if (a >= 0xe0) for (const c of [0x7f, 0x80, 0xbf, 0xc0]) agrees(new Uint8Array([a, b, c]))
        if (a >= 0xf0) for (const c of [0x7f, 0x80, 0xc0]) agrees(new Uint8Array([a, b, 0x80, c]))
      }
  })
  it('does not lean on the engine: one that ignores `fatal` changes nothing', () => {
    vi.stubGlobal(
      'TextDecoder',
      class {
        decode = (): string => ''
      },
    )
    try {
      expect(isUtf8([new Uint8Array([0x61, 0xe9, 0x0a])])).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('a character split between two pieces is still valid', () => {
    const euro = bytes('€')
    expect(isUtf8([euro.slice(0, 1), euro.slice(1)])).toBe(true)
  })
})
