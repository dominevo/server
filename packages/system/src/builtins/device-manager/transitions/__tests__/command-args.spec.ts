import { z } from 'zod'
import { describe, expect, it, vi } from 'vitest'
import { COMMAND_ARGS_MAX_BYTES, createCommandArgsPreparer } from '../command-args.js'

const secret = z.string().meta({ secret: true })

describe('command args preparer (D1022)', () => {
  const inputs = new Map<string, z.ZodType>([
    ['lock|unlockWith', z.object({ deviceId: z.number(), code: secret, note: z.string() })],
    [
      'hub|configure',
      z.object({
        deviceId: z.number(),
        auth: secret.optional(),
        rows: z.array(z.object({ name: z.string(), token: secret })),
        creds: z.record(z.string(), secret),
        blob: z.object({ a: z.string() }).meta({ secret: true }),
      }),
    ],
    ['switch|setState', z.object({ deviceId: z.number(), on: z.boolean() })],
  ])
  const prepare = createCommandArgsPreparer((cap, method) => inputs.get(`${cap}|${method}`))

  it('drops the routing keys and keeps the rest', () => {
    expect(
      prepare('switch', 'setState', { deviceId: 7, nodeId: 'hub', caller: 'x', on: true }),
    ).toEqual({
      on: true,
    })
  })

  it('replaces a value the schema declares secret', () => {
    const out = prepare('lock', 'unlockWith', { deviceId: 7, code: '123456', note: 'front door' })
    expect(out).toEqual({ code: '***', note: 'front door' })
    expect(JSON.stringify(out)).not.toContain('123456')
  })

  it('redacts everything when the method has no known schema but a key names a credential', () => {
    expect(prepare('unknown', 'x', { deviceId: 7, password: 'hunter2', a: 1 })).toEqual({
      password: '***',
      a: 1,
    })
  })

  it('replaces an oversized argument bag with a marker, not a prefix', () => {
    const out = prepare('switch', 'setState', {
      deviceId: 7,
      blob: 'x'.repeat(COMMAND_ARGS_MAX_BYTES * 2),
    })
    expect(out).toEqual({ _truncated: true })
  })

  it('looks into a bounded number of values, whatever the bag holds', () => {
    const read = vi.fn(() => 1)
    const entry = Object.defineProperty({}, 'x', { enumerable: true, get: read })
    expect(prepare('switch', 'x', { rows: Array(5_000).fill(entry) })).toEqual({ _truncated: true })
    const rows = Array(5_000).fill({ token: 'abc' })
    expect(prepare('hub', 'configure', { rows })).toEqual({ _truncated: true })
    expect(read).not.toHaveBeenCalled()
  })

  it('writes nothing of what lies under the depth the nets reach when it is too large', () => {
    let deep: unknown = Array(5_000).fill('text')
    for (let i = 0; i < 10; i += 1) deep = { in: deep }
    const written = vi.spyOn(JSON, 'stringify')
    try {
      expect(prepare('switch', 'x', { deep })).toEqual({ _truncated: true })
      expect(written).not.toHaveBeenCalled()
    } finally {
      written.mockRestore()
    }
  })

  it('keeps a bag whose size is all in a secret', () => {
    const out = prepare('lock', 'unlockWith', { code: 'x'.repeat(100_000), note: 'ok' })
    expect(out).toEqual({ code: '***', note: 'ok' })
  })

  it('redacts a nested value under a credential-named key', () => {
    const out = prepare('switch', 'setState', { deviceId: 7, options: { token: 'abc', fine: 1 } })
    expect(out).toEqual({ options: { token: '***', fine: 1 } })
  })

  it('redacts a pin, an otp and a code of any type, at any depth', () => {
    const out = prepare('lock', 'x', {
      pin: 1234,
      otp: '998877',
      nested: [{ code: 5 }],
      note: 'ok',
    })
    expect(JSON.stringify(out)).not.toMatch(/1234|998877|:5/)
    expect(out).toMatchObject({ note: 'ok' })
  })

  it('keeps keyFrame-style words that merely contain key or code', () => {
    const out = prepare('camera', 'x', {
      keyFrame: true,
      encoder: 'h264',
      mapping: 'a',
      statusText: 'b',
    })
    expect(out).toEqual({ keyFrame: true, encoder: 'h264', mapping: 'a', statusText: 'b' })
  })

  it('applies secret paths with their nesting: arrays, maps and an object declared secret', () => {
    const out = prepare('hub', 'configure', {
      deviceId: 7,
      rows: [
        { name: 'a', token: 'T1' },
        { name: 'b', token: 'T2' },
      ],
      creds: { one: 'S1', two: 'S2' },
      blob: { a: 'whole' },
    })
    expect(out).toEqual({
      rows: [
        { name: 'a', token: '***' },
        { name: 'b', token: '***' },
      ],
      creds: { one: '***', two: '***' },
      blob: '***',
    })
  })

  it('masks a URL credential inside a free-text argument', () => {
    const out = prepare('switch', 'x', { url: 'rtsp://admin:hunter22@10.0.0.5/live' })
    expect(JSON.stringify(out)).not.toContain('hunter22')
  })

  it.each([0, 9])('leaves out bytes over the limit, %i levels down', (depth) => {
    const bytes = new Uint8Array(20_000)
    let value: unknown = bytes
    for (let i = 0; i < depth; i += 1) value = { a: value }
    const listed = vi.spyOn(Object, 'keys')
    try {
      expect(prepare('camera', 'x', { value })).toEqual({ _truncated: true })
      expect(listed.mock.calls.some(([of]) => of === bytes)).toBe(false)
    } finally {
      listed.mockRestore()
    }
  })
})
