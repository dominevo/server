import { describe, expect, it } from 'vitest'
import { rtpPayloadOf } from '../stream-broker/rtp-payload.js'

const PAYLOAD = [0xaa, 0xbb, 0xcc, 0xdd, 0xee]

function packet(opts: { cc?: number; ext?: number; pad?: number }): Buffer {
  const cc = opts.cc ?? 0
  const first =
    0x80 | (opts.pad !== undefined ? 0x20 : 0) | (opts.ext !== undefined ? 0x10 : 0) | cc
  const header = [first, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]
  const csrc = new Array<number>(4 * cc).fill(0x11)
  const ext =
    opts.ext === undefined
      ? []
      : [0xbe, 0xde, 0, opts.ext, ...new Array<number>(4 * opts.ext).fill(0x22)]
  const pad = opts.pad === undefined ? [] : [...new Array<number>(opts.pad - 1).fill(0), opts.pad]
  return Buffer.from([...header, ...csrc, ...ext, ...PAYLOAD, ...pad])
}

describe('rtpPayloadOf', () => {
  it('a plain packet starts after 12 bytes', () => {
    expect([...(rtpPayloadOf(packet({})) ?? [])]).toEqual(PAYLOAD)
  })

  it('skips the CSRC list, the header extension and the padding', () => {
    expect([...(rtpPayloadOf(packet({ cc: 2, ext: 3, pad: 4 })) ?? [])]).toEqual(PAYLOAD)
  })

  it('refuses a packet shorter than its own header claims', () => {
    expect(rtpPayloadOf(packet({ cc: 2 }).subarray(0, 16))).toBeNull()
    expect(rtpPayloadOf(Buffer.alloc(8))).toBeNull()
  })
})
