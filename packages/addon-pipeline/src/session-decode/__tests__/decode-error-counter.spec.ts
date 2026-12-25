/**
 * libav errors are counted while none is printed (D1245). The first block is
 * the real decoder on a damaged stream; the lines of the second are the ones
 * libav writes for a lost GPU, which no test host can produce.
 */
import { describe, expect, it } from 'vitest'
import {
  packetsOf,
  readBitstream,
  rebuild,
} from '../../stream-broker/__tests__/fixtures/slow-client.js'
import {
  classifyDecodeError,
  DecodeErrorCounter,
  isGpuFaultEvidence,
} from '../decode-error-counter.js'
import { listenToLibavErrors } from '../libav-error-tap.js'

async function countsFor(skipPicture: number | null) {
  const nav = await import('node-av')
  const constants = await import('node-av/constants')
  const counter = new DecodeErrorCounter()
  const packets = packetsOf('h265', readBitstream('closed-gop-multi-slice.h265'))
  const kept = packets.filter(({ picture }) => picture !== skipPicture)
  const fatal: string[] = []
  listenToLibavErrors(nav.Log, constants, {
    onError: (message) => counter.note(message),
    onFatal: (message) => fatal.push(message),
  })
  expect(nav.Log.getLevel()).toBe(constants.AV_LOG_FATAL)
  try {
    const bytes = rebuild(
      'h265',
      kept.map(({ packet }) => packet.data),
    )
    const demuxer = await nav.Demuxer.open(bytes, { format: 'hevc' })
    const stream = demuxer.video()
    if (!stream) throw new Error('no video stream')
    const decoder = await nav.Decoder.create(stream, { exitOnError: false })
    for await (const frame of decoder.frames(demuxer.packets(stream.index))) frame?.free()
    await new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)))
    decoder[Symbol.dispose]()
    demuxer[Symbol.dispose]()
  } finally {
    nav.Log.setCallback(null)
  }
  // ERROR lines are only counted.
  expect(fatal).toEqual([])
  return counter.totals
}

describe('libav errors, counted at level FATAL', () => {
  it('a whole stream counts nothing', async () => {
    expect(await countsFor(null)).toEqual({ missingRef: 0, corrupt: 0, hardware: 0, other: 0 })
  })

  it('a stream with one reference picture missing counts missing references', async () => {
    const totals = await countsFor(1)
    expect(totals.missingRef).toBeGreaterThan(0)
    expect(totals.hardware).toBe(0)
  })
})

describe('classifyDecodeError', () => {
  it.each([
    ['Could not find ref with POC 13', 'missingRef'],
    ['Error constructing the frame RPS.', 'missingRef'],
    ['co located POCs unavailable', 'missingRef'],
    ['First slice in a frame missing.', 'corrupt'],
    ['missing picture in access unit with size 28', 'corrupt'],
    ['Failed to sync surface 0x4: 1 (operation failed).', 'hardware'],
    ['Failed to end picture decode issue: 1 (operation failed).', 'hardware'],
    ['Failed to begin picture decode issue: 1 (operation failed).', 'hardware'],
    ['Failed to create slice parameter buffer: 2 (resource allocation failed).', 'hardware'],
    ['vaEndPicture returned 1', 'hardware'],
    ['hardware accelerator failed to decode picture', 'hardware'],
    ['The slice_qp 61 is outside the valid range [0, 51].', 'other'],
    ['Invalid value for collocated_ref_idx', 'corrupt'],
    ['Failed setup for format vaapi: hwaccel initialisation returned error.', 'hardware'],
    ['Something new', 'other'],
  ])('%s', (message, kind) => {
    expect(classifyDecodeError(message)).toBe(kind)
  })
})

describe('isGpuFaultEvidence', () => {
  // What libav's D3D11 and DXVA2 decoders write; they name neither API.
  it.each([
    'Failed to begin frame: 0x887a0005',
    'Failed to get a buffer for 2: 0x887a0005',
    'Failed to add picture parameter buffer',
    'Failed to add inverse quantization matrix buffer',
    'Failed to add bitstream or slice control buffer',
    'Failed to execute: 0x887a0005',
    'Failed to end frame: 0x887a0005',
  ])('a Windows driver line is: %s', (message) => {
    expect(isGpuFaultEvidence(message)).toBe(true)
  })

  it('the generic line of a refused picture is not', () => {
    expect(isGpuFaultEvidence('hardware accelerator failed to decode picture')).toBe(false)
  })
})
