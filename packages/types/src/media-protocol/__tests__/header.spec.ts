import { describe, expect, it } from 'vitest'
import {
  HUB_TO_PAGE_KINDS,
  MEDIA_HEADER_BYTES,
  MEDIA_KIND_MAX_BYTES,
  MEDIA_PIECE_MAX_BYTES,
} from '../limits.js'
import {
  decodeMediaMessage,
  encodeMediaFiller,
  encodeMediaMessage,
  type MediaHeaderInput,
} from '../header.js'
import { MediaReassembler } from '../pieces.js'
import { fromHex, hex } from './bit-builder.js'

const UNIT: MediaHeaderInput = {
  kind: 'video-unit',
  flags: { keyframe: true, burst: true },
  seq: 0x01020304,
  timeMs: 0x05060708,
  epoch: 0x0a0b,
  run: 0x0c0d,
  stream: 0x0e0f,
}
const GOLDEN = '02 05 0014 01020304 05060708 0000 0a0b 0c0d 0e0f'

describe('the binary header', () => {
  it('writes filler that every reader skips', () => {
    const filler = encodeMediaFiller(0x0e0f, fromHex('aabb'))
    expect(hex(filler)).toBe(hex(fromHex('07 00 0014 00000000 00000000 0000 0000 0000 0e0f aabb')))
    const reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })
    expect(reader.take(filler)).toEqual({ status: 'skipped' })
  })

  it('writes the golden bytes', () => {
    expect(hex(encodeMediaMessage(UNIT, fromHex('aabb')))).toBe(hex(fromHex(`${GOLDEN} aabb`)))
  })

  it.each([
    ['video-config', 1],
    ['video-unit', 2],
    ['audio-config', 3],
    ['audio-frame', 4],
    ['still', 5],
    ['voice', 6],
  ] as const)('gives %s the code %i, both ways', (kind, code) => {
    const bytes = encodeMediaMessage({ ...UNIT, kind }, fromHex('01'))
    expect(bytes[0]).toBe(code)
    expect(decodeMediaMessage(bytes)).toMatchObject({ ok: true, value: { header: { kind } } })
  })

  it.each([
    ['keyframe', 1],
    ['discontinuity', 2],
    ['burst', 4],
    ['still', 8],
  ] as const)('gives the flag %s the bit %i, both ways', (flag, bit) => {
    const bytes = encodeMediaMessage({ ...UNIT, flags: { [flag]: true } }, fromHex('01'))
    expect(bytes[1]).toBe(bit)
    const decoded = decodeMediaMessage(bytes)
    expect(decoded.ok && decoded.value.header.flags).toEqual({
      keyframe: false,
      discontinuity: false,
      burst: false,
      still: false,
      more: false,
      [flag]: true,
    })
  })

  it('reads every field back, from a view that does not start at byte 0', () => {
    const backing = fromHex(`ffffff 02 1f 0014 fffffffe fffffffd 1234 0001 0002 0003 cafe`)
    const decoded = decodeMediaMessage(backing.subarray(3))
    expect(decoded).toEqual({
      ok: true,
      value: {
        header: {
          kind: 'video-unit',
          flags: { keyframe: true, discontinuity: true, burst: true, still: true, more: true },
          seq: 0xfffffffe,
          timeMs: 0xfffffffd,
          ptsMinusDtsMs: 0x1234,
          epoch: 1,
          run: 2,
          stream: 3,
        },
        payload: fromHex('cafe'),
      },
    })
  })

  it('skips the part of a longer header it does not know, and flag bits it does not know', () => {
    const decoded = decodeMediaMessage(
      fromHex('02 e1 0018 00000001 00000002 0000 0003 0004 0005 deadbeef aabb'),
    )
    expect(decoded.ok && hex(decoded.value.payload)).toBe('aabb')
    expect(decoded.ok && decoded.value.header).toMatchObject({ seq: 1, stream: 5 })
  })

  it('names a kind it does not know, so the caller can skip it', () => {
    const later = fromHex('07 00 0014 00000001 00000002 0000 0003 0004 0005 aabb')
    expect(decodeMediaMessage(later)).toEqual({ ok: false, reason: 'unknown-kind' })
  })

  it('refuses every truncation of the header', () => {
    const whole = fromHex(`${GOLDEN} aabb`)
    for (let length = 0; length < MEDIA_HEADER_BYTES; length += 1) {
      expect(decodeMediaMessage(whole.subarray(0, length))).toEqual({
        ok: false,
        reason: 'truncated',
      })
    }
  })

  it('refuses a header length below 20 or past the end of the message', () => {
    const at = (length: string): Uint8Array =>
      fromHex(`02 00 ${length} 00000001 00000002 0000 0003 0004 0005 aabb`)
    expect(decodeMediaMessage(at('0013'))).toEqual({ ok: false, reason: 'bad-header-length' })
    expect(decodeMediaMessage(at('0017'))).toEqual({ ok: false, reason: 'truncated' })
    expect(decodeMediaMessage(at('ffff'))).toEqual({ ok: false, reason: 'truncated' })
  })

  it('refuses an empty payload and one over the limit of its kind', () => {
    expect(decodeMediaMessage(fromHex(GOLDEN))).toEqual({ ok: false, reason: 'empty' })
    const voice = new Uint8Array(MEDIA_HEADER_BYTES + MEDIA_KIND_MAX_BYTES.voice + 1)
    voice.set(fromHex('06 00 0014 00000001 00000002 0000 0000 0000 0001'))
    expect(decodeMediaMessage(voice)).toEqual({ ok: false, reason: 'too-large' })
    expect(decodeMediaMessage(voice.subarray(0, -1)).ok).toBe(true)
  })

  it('refuses stream 0, which no stream has', () => {
    expect(
      decodeMediaMessage(fromHex('06 00 0014 00000001 00000002 0000 0000 0000 0000 aa')),
    ).toEqual({ ok: false, reason: 'malformed' })
  })

  it('refuses a message over the piece size, and pieces of a kind that has none', () => {
    const large = new Uint8Array(MEDIA_PIECE_MAX_BYTES + 1)
    large.set(fromHex(GOLDEN))
    expect(decodeMediaMessage(large)).toEqual({ ok: false, reason: 'too-large' })
    expect(decodeMediaMessage(large.subarray(0, -1)).ok).toBe(true)
    const cut = (code: string): Uint8Array =>
      fromHex(`${code} 10 0014 00000001 00000002 0000 0000 0000 0001 aa`)
    for (const code of ['01', '03', '04', '06']) {
      expect(decodeMediaMessage(cut(code))).toEqual({ ok: false, reason: 'malformed' })
    }
    for (const code of ['02', '05']) expect(decodeMediaMessage(cut(code)).ok).toBe(true)
  })

  it('wraps the counters and never wraps the stream', () => {
    const wrapped = decodeMediaMessage(
      encodeMediaMessage(
        { ...UNIT, seq: 2 ** 32 + 7, timeMs: 2 ** 32 + 8, epoch: 65536 + 9, run: 65536 + 10 },
        fromHex('01'),
      ),
    )
    expect(wrapped.ok && wrapped.value.header).toMatchObject({
      seq: 7,
      timeMs: 8,
      epoch: 9,
      run: 10,
    })
    for (const stream of [65536, -1, 1.5, Number.NaN]) {
      expect(() => encodeMediaMessage({ ...UNIT, stream }, fromHex('01'))).toThrow(RangeError)
    }
    expect(() => encodeMediaMessage({ ...UNIT, timeMs: -1 }, fromHex('01'))).toThrow(RangeError)
    expect(() => encodeMediaMessage(UNIT, new Uint8Array(0))).toThrow(RangeError)
  })
})
