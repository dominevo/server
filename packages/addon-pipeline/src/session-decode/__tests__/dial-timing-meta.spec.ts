import { describe, expect, it } from 'vitest'
import { dialTimingMeta } from '../dial-timing-meta.js'

const TIMING = {
  hwContextMs: 1,
  demuxerOpenMs: 2,
  decoderCreateMs: 3,
  firstDecodeMs: 4,
  streamInfoProbed: false,
}

describe('dialTimingMeta', () => {
  it('says how the session decodes and where it scales', () => {
    expect(dialTimingMeta({ ...TIMING, decodeBackend: 'vaapi', scalePath: 'cpu' })).toEqual({
      ...TIMING,
      decodeBackend: 'vaapi',
      scalePath: 'cpu',
    })
  })

  it('leaves out what the worker did not report', () => {
    expect(Object.keys(dialTimingMeta(TIMING))).toEqual(Object.keys(TIMING))
    expect(dialTimingMeta(null)).toEqual({})
  })
})
