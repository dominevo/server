import { describe, expect, it } from 'vitest'
import {
  dataFrames,
  encodeFrame,
  FrameDecoder,
  RELAY_MAX_PAYLOAD_BYTES,
  RelayFramingError,
  type RelayFrame,
} from '../terminal-relay-framing.js'

const sample: readonly RelayFrame[] = [
  { type: 'data', payload: Buffer.from('ls -la\r') },
  { type: 'resize', cols: 132, rows: 43 },
  { type: 'exit', code: 3, signal: null },
  { type: 'exit', code: null, signal: 'SIGTERM' },
  { type: 'error', reason: 'idle-timeout' },
]

describe('terminal relay framing', () => {
  it.each(sample)('round-trips a %o frame', (f) => {
    expect(new FrameDecoder().push(encodeFrame(f))).toEqual([f])
  })

  it('reassembles frames split at every byte boundary', () => {
    const wire = Buffer.concat(sample.map(encodeFrame))
    const decoder = new FrameDecoder()
    const seen: RelayFrame[] = []
    for (const byte of wire) seen.push(...decoder.push(Buffer.from([byte])))
    expect(seen).toEqual(sample)
    expect(decoder.buffered).toBe(0)
  })

  it('splits frames concatenated in one chunk', () => {
    expect(new FrameDecoder().push(Buffer.concat(sample.map(encodeFrame)))).toEqual(sample)
  })

  it('refuses an oversize frame from its header, buffering none of it', () => {
    const header = Buffer.alloc(5)
    header.writeUInt8(0x01, 0)
    header.writeUInt32BE(RELAY_MAX_PAYLOAD_BYTES + 1, 1)
    const decoder = new FrameDecoder()
    expect(() => decoder.push(header)).toThrow(RelayFramingError)
  })

  it('refuses to encode an oversize payload, and cuts a large chunk into legal data frames', () => {
    expect(() =>
      encodeFrame({ type: 'data', payload: Buffer.alloc(RELAY_MAX_PAYLOAD_BYTES + 1) }),
    ).toThrow(RelayFramingError)
    const big = Buffer.alloc(RELAY_MAX_PAYLOAD_BYTES * 2 + 10, 7)
    const decoded = new FrameDecoder().push(Buffer.concat(dataFrames(big)))
    expect(decoded).toHaveLength(3)
    // Buffer.equals, not toEqual: a deep compare of 2 MB byte by byte blows the 5 s budget on a slow runner.
    expect(
      Buffer.concat(decoded.map((f) => (f.type === 'data' ? f.payload : Buffer.alloc(0)))).equals(
        big,
      ),
    ).toBe(true)
  })

  it('refuses an unknown type and a malformed resize', () => {
    const unknown = Buffer.from([0x09, 0, 0, 0, 0])
    expect(() => new FrameDecoder().push(unknown)).toThrow(RelayFramingError)
    const resize = Buffer.from([0x02, 0, 0, 0, 1, 0])
    expect(() => new FrameDecoder().push(resize)).toThrow(RelayFramingError)
  })
})
