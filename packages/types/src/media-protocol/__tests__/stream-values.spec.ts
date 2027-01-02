import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  decodeHubMessage,
  decodeMediaMessage,
  decodePageMessage,
  encodeMediaMessage,
  encodeMediaText,
  type HubMessage,
  MEDIA_KIND_CODES,
  MEDIA_KIND_MAX_BYTES,
  readStreamValues,
  STREAM_VALUE_KINDS,
  STREAM_VALUES_MAX_BYTES,
} from '../index.js'

/** The cases both ends of the format are tested against; the app reads a copy of this file. */
const VectorsSchema = z.object({
  kind: z.number(),
  maxPayloadBytes: z.number(),
  frames: z.array(
    z.object({
      name: z.string(),
      hex: z.string(),
      taken: z.boolean(),
      timeMs: z.number().optional(),
      run: z.number().optional(),
      stream: z.number().optional(),
      payload: z.string().optional(),
    }),
  ),
  payloads: z.array(z.object({ name: z.string(), text: z.string(), read: z.unknown() })),
})
const vectors = VectorsSchema.parse(
  JSON.parse(readFileSync(new URL('../vectors/values.json', import.meta.url), 'utf8')),
)

const bytesOf = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'))

/** `null`: not UTF-8. */
function textOf(payload: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(payload)
  } catch {
    return null
  }
}

describe('the values of a stream, by the shared vectors', () => {
  it('has the kind and the size the vectors name', () => {
    expect(MEDIA_KIND_CODES.values).toBe(vectors.kind)
    expect(MEDIA_KIND_MAX_BYTES.values).toBe(vectors.maxPayloadBytes)
    expect(STREAM_VALUES_MAX_BYTES).toBe(vectors.maxPayloadBytes)
  })

  it('holds the refused inputs too', () => {
    const names = vectors.payloads.map((payload) => payload.name).join('\n')
    expect(names).toMatch(/too many boxes/)
    expect(names).toMatch(/does not know is ignored/)
    expect(names).toMatch(/does not validate is dropped alone/)
    expect(vectors.frames.filter((frame) => !frame.taken).length).toBeGreaterThan(3)
  })

  it.each(vectors.frames)('frame: $name', (frame) => {
    const message = decodeMediaMessage(bytesOf(frame.hex))
    const text =
      message.ok && message.value.header.kind === 'values' ? textOf(message.value.payload) : null
    const values = text === null ? null : readStreamValues(text)
    expect(values !== null).toBe(frame.taken)
    if (!frame.taken || !message.ok) return
    const { timeMs, run, stream } = message.value.header
    expect({ timeMs, run, stream, payload: text }).toEqual({
      timeMs: frame.timeMs,
      run: frame.run,
      stream: frame.stream,
      payload: frame.payload,
    })
  })

  it.each(vectors.payloads)('payload: $name', ({ text, read }) => {
    expect(readStreamValues(text) ?? {}).toEqual(read)
  })

  it('writes a message a reader of the vectors takes', () => {
    const payload = new TextEncoder().encode('{"motion":null}')
    const header = { kind: 'values', seq: 7, timeMs: 1500, epoch: 0, run: 3, stream: 2 } as const
    const read = decodeMediaMessage(encodeMediaMessage(header, payload))
    expect(read.ok && read.value.header).toMatchObject({
      kind: 'values',
      timeMs: 1500,
      run: 3,
      stream: 2,
    })
  })

  it('names every kind once', () => {
    expect(new Set(STREAM_VALUE_KINDS).size).toBe(STREAM_VALUE_KINDS.length)
    expect(STREAM_VALUE_KINDS).toContain('audioLevel')
  })
})

describe('asking for the values of a stream', () => {
  const open = {
    t: 'open',
    stream: 1,
    camera: 5,
    start: { kind: 'live', intent: 'glance' },
    profile: 'auto',
    accept: { yes: [], no: [] },
    audio: false,
    talk: false,
  } as const

  it('reads an open that asks, and one of before that does not', () => {
    const asked = decodePageMessage(
      JSON.stringify({ ...open, values: ['boxes', 'motion', 'later'] }),
    )
    expect(asked).toEqual({ ok: true, value: { ...open, values: ['boxes', 'motion', 'later'] } })
    expect(decodePageMessage(JSON.stringify(open))).toEqual({ ok: true, value: open })
  })

  it('keeps an open whose values cannot be read, without them', () => {
    expect(decodePageMessage(JSON.stringify({ ...open, values: 'boxes' }))).toEqual({
      ok: true,
      value: open,
    })
  })

  it('reads the texts the app writes', () => {
    expect(decodePageMessage('{"t":"setValues","stream":1,"values":["audioLevel"]}')).toEqual({
      ok: true,
      value: { t: 'setValues', stream: 1, values: ['audioLevel'] },
    })
    expect(decodePageMessage('{"t":"setAutoHold","stream":1,"on":true}')).toEqual({
      ok: true,
      value: { t: 'setAutoHold', stream: 1, on: true },
    })
  })

  it('writes the answer the app reads, and reads a reason of a later hub as other', () => {
    const golden =
      '{"t":"values","stream":2,"given":["boxes","motion"],"refused":[{"kind":"osd","reason":"not-available"}]}'
    const answer: HubMessage = {
      t: 'values',
      stream: 2,
      given: ['boxes', 'motion'],
      refused: [{ kind: 'osd', reason: 'not-available' }],
    }
    expect(encodeMediaText(answer)).toBe(golden)
    expect(decodeHubMessage(golden)).toEqual({ ok: true, value: answer })
    const later = decodeHubMessage(
      '{"t":"values","stream":2,"given":[],"refused":[{"kind":"x","reason":"later-word"}]}',
    )
    expect(later.ok && later.value).toMatchObject({ refused: [{ kind: 'x', reason: 'other' }] })
  })

  it('names both features in a welcome, and says how long a hold lasts', () => {
    const welcome = decodeHubMessage(
      '{"t":"welcome","limits":{"streams":4},"features":["auto","values","auto-hold"]}',
    )
    expect(welcome.ok && welcome.value).toMatchObject({ features: ['auto', 'values', 'auto-hold'] })
    expect(decodeHubMessage('{"t":"autoHold","stream":1,"on":true,"forMs":600000}')).toEqual({
      ok: true,
      value: { t: 'autoHold', stream: 1, on: true, forMs: 600000 },
    })
  })
})
