import { describe, expect, it } from 'vitest'
import { limitsFrom, shellAllowance } from '../net-limits.js'
import { deviceKind, dialQuery, parseWireFrame } from '../terminal-wire.js'

const SESSION_FRAME = (limits: unknown): string =>
  JSON.stringify({
    type: 'session',
    sessionId: 's-1',
    graceMs: 600000,
    tailBytes: 262144,
    ...(limits === undefined ? {} : { limits }),
  })

describe('shell limits', () => {
  it('knows no limit until the hub named one, and never reads it as zero', () => {
    expect(limitsFrom(null)).toEqual({ known: false })
    expect(shellAllowance(limitsFrom(null), { onHost: 50, ofUser: 50 })).toEqual({ ok: true })
  })

  it('uses the numbers of the session frame, not the static ones', () => {
    const frame = parseWireFrame(SESSION_FRAME({ perHost: 5, perUser: 9, hub: 20 }))
    if (frame === null || frame.kind !== 'session') throw new Error('not a session frame')
    expect(limitsFrom(frame.limits)).toEqual({ known: true, perHost: 5, perUser: 9, hub: 20 })
  })

  it('a session frame the hub schema does not accept is ignored, so limits stay unknown', () => {
    expect(parseWireFrame(SESSION_FRAME(undefined))).toBeNull()
    expect(limitsFrom(null)).toEqual({ known: false })
  })

  it('refuses a fourth shell on one host and a fifth for one person', () => {
    const limits = limitsFrom({ perHost: 3, perUser: 4, hub: 8 })
    expect(shellAllowance(limits, { onHost: 2, ofUser: 2 })).toEqual({ ok: true })
    expect(shellAllowance(limits, { onHost: 3, ofUser: 3 })).toEqual({
      ok: false,
      scope: 'host',
      max: 3,
    })
    expect(shellAllowance(limits, { onHost: 1, ofUser: 4 })).toEqual({
      ok: false,
      scope: 'user',
      max: 4,
    })
  })

  it('judges by the hub numbers once they are known', () => {
    const limits = limitsFrom({ perHost: 5, perUser: 9, hub: 8 })
    expect(shellAllowance(limits, { onHost: 4, ofUser: 8 })).toEqual({ ok: true })
    expect(shellAllowance(limits, { onHost: 5, ofUser: 5 })).toEqual({
      ok: false,
      scope: 'host',
      max: 5,
    })
  })
})

describe('the session wire', () => {
  it('reads attached, exit and error frames and ignores what it does not know', () => {
    expect(
      parseWireFrame('{"type":"attached","sessionId":"s","replayedBytes":10,"truncated":true}'),
    ).toEqual({ kind: 'attached', sessionId: 's', replayedBytes: 10, truncated: true })
    expect(parseWireFrame('{"type":"exit","code":2}')).toEqual({
      kind: 'exit',
      code: 2,
      signal: null,
    })
    expect(parseWireFrame('{"type":"error","reason":"taken-over"}')).toEqual({
      kind: 'error',
      reason: 'taken-over',
      detail: null,
    })
    expect(parseWireFrame('{"type":"nope"}')).toBeNull()
    expect(parseWireFrame('not json')).toBeNull()
  })

  it('dials a new shell by host and a re-attach by session, never both', () => {
    expect(dialQuery({ kind: 'new', hostId: 'h 1' }, 80, 24)).toBe('hostId=h%201&cols=80&rows=24')
    expect(dialQuery({ kind: 'attach', sessionId: 's-1' }, 100, 30)).toBe(
      'sessionId=s-1&cols=100&rows=30',
    )
  })

  it('names its device on a dial and on a re-attach, and says nothing when it has no name', () => {
    expect(dialQuery({ kind: 'new', hostId: 'h1' }, 80, 24, 'Phone & tablet')).toBe(
      'hostId=h1&cols=80&rows=24&device=Phone%20%26%20tablet',
    )
    expect(dialQuery({ kind: 'attach', sessionId: 's-1' }, 80, 24, 'Computer')).toBe(
      'sessionId=s-1&cols=80&rows=24&device=Computer',
    )
    expect(dialQuery({ kind: 'new', hostId: 'h1' }, 80, 24, null)).toBe('hostId=h1&cols=80&rows=24')
  })

  it('labels the device by what it is: a phone, a tablet, a computer', () => {
    expect(deviceKind('ios', 'phone')).toBe('phone')
    expect(deviceKind('android', 'wide')).toBe('tablet')
    expect(deviceKind('web', 'wide')).toBe('computer')
    expect(deviceKind('web', 'phone')).toBe('browser')
  })
})
