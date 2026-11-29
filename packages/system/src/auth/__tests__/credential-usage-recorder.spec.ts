/**
 * The shared credential usage recorder (design `credential-last-use`).
 *
 * Disarm checks:
 *   - persist on every record() → "no write per request" fails;
 *   - drop the retry bookkeeping (reset `pending` before the sink answers) →
 *     "a failed persist loses no use" fails;
 *   - audit on every record() → the 5-minute window spec fails.
 */
import { describe, expect, it } from 'vitest'
import {
  CredentialUsageRecorder,
  type UsageAuditEvent,
  type UsageStamp,
} from '../credential-usage-recorder.js'

const MINUTE = 60_000

function setup(options: { failPersist?: () => boolean } = {}) {
  let at = 1_000_000
  const stamps: { id: string; stamp: UsageStamp }[] = []
  const audits: UsageAuditEvent[] = []
  const errors: { message: string; meta: Record<string, unknown> | undefined }[] = []
  const recorder = new CredentialUsageRecorder({ now: () => at })
  recorder.setLogger({
    error: (message, o) => errors.push({ message, meta: o?.meta }),
  })
  recorder.bindSink('credential-token', async (id, stamp) => {
    if (options.failPersist?.() === true) throw new Error('disk busy')
    stamps.push({ id, stamp })
  })
  recorder.bindAudit(async (event) => {
    audits.push(event)
  })
  return {
    recorder,
    stamps,
    audits,
    errors,
    advance: (ms: number) => {
      at += ms
    },
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  }
}

const USE = { kind: 'credential-token', credentialId: 't1', userId: 'u1' } as const

describe('credential usage recorder — persistence', () => {
  it('stamps the first use at once, then at most once a minute with the accumulated count', async () => {
    const h = setup()
    h.recorder.record({ ...USE, ip: '192.0.2.1', client: 'curl/8' })
    await h.settle()
    expect(h.stamps).toHaveLength(1)
    expect(h.stamps[0]?.stamp).toMatchObject({
      lastUsedFrom: '192.0.2.1',
      lastUsedClient: 'curl/8',
      useCount: 1,
    })
    for (let i = 0; i < 50; i += 1) {
      h.advance(500)
      h.recorder.record({ ...USE, ip: '192.0.2.1', client: 'curl/8' })
    }
    await h.settle()
    expect(h.stamps).toHaveLength(1)
    h.advance(MINUTE)
    h.recorder.record({ ...USE, ip: '192.0.2.1', client: 'curl/8' })
    await h.settle()
    expect(h.stamps).toHaveLength(2)
    expect(h.stamps[1]?.stamp.useCount).toBe(51)
  })

  it('a failed persist is logged with kind and id, never throws, and loses no use', async () => {
    let failing = true
    const h = setup({ failPersist: () => failing })
    expect(() => h.recorder.record({ ...USE })).not.toThrow()
    await h.settle()
    expect(h.errors).toHaveLength(1)
    expect(h.errors[0]?.meta).toMatchObject({ kind: 'credential-token', credentialId: 't1' })
    failing = false
    h.advance(MINUTE)
    h.recorder.record({ ...USE })
    await h.settle()
    expect(h.stamps).toHaveLength(1)
    expect(h.stamps[0]?.stamp.useCount).toBe(2)
  })

  it('flush writes what is still pending (shutdown)', async () => {
    const h = setup()
    h.recorder.record({ ...USE })
    await h.settle()
    h.advance(1_000)
    h.recorder.record({ ...USE })
    h.recorder.record({ ...USE })
    expect(h.stamps).toHaveLength(1)
    await h.recorder.flush()
    expect(h.stamps).toHaveLength(2)
    expect(h.stamps[1]?.stamp.useCount).toBe(2)
  })

  it('a request without an address keeps the last known one', async () => {
    const h = setup()
    h.recorder.record({ ...USE, ip: '192.0.2.9', client: 'app/1' })
    await h.settle()
    h.advance(MINUTE)
    h.recorder.record({ ...USE })
    await h.settle()
    expect(h.stamps[1]?.stamp).toMatchObject({ lastUsedFrom: '192.0.2.9', lastUsedClient: 'app/1' })
  })

  it('bounds the client label', async () => {
    const h = setup()
    h.recorder.record({ ...USE, client: 'x'.repeat(5_000) })
    await h.settle()
    expect(h.stamps[0]?.stamp.lastUsedClient?.length).toBeLessThanOrEqual(120)
  })
})

describe('credential usage recorder — audit windows', () => {
  it('writes one row per credential per 5-minute window', async () => {
    const h = setup()
    for (let i = 0; i < 200; i += 1) {
      h.recorder.record({ ...USE, ip: '192.0.2.1', client: 'curl/8' })
      h.advance(1_000)
    }
    await h.settle()
    // 200 s of traffic: one window.
    expect(h.audits).toHaveLength(1)
    expect(h.audits[0]).toMatchObject({
      kind: 'credential-token',
      credentialId: 't1',
      userId: 'u1',
      client: 'curl/8',
      ip: '192.0.2.1',
    })
    h.advance(5 * MINUTE)
    h.recorder.record({ ...USE, ip: '192.0.2.1', client: 'curl/8' })
    await h.settle()
    expect(h.audits).toHaveLength(2)
    // The second row reports the 200 requests of the window it closes.
    expect(h.audits[1]?.requests).toBe(200)
  })

  it('writes a row at once when the address or the client changes', async () => {
    const h = setup()
    h.recorder.record({ ...USE, ip: '192.0.2.1', client: 'curl/8' })
    h.recorder.record({ ...USE, ip: '192.0.2.1', client: 'curl/8' })
    h.recorder.record({ ...USE, ip: '198.51.100.7', client: 'curl/8' })
    await h.settle()
    expect(h.audits.map((a) => a.ip)).toEqual(['192.0.2.1', '198.51.100.7'])
    expect(h.audits[1]?.requests).toBe(2)
    h.recorder.record({ ...USE, ip: '198.51.100.7', client: 'other/2' })
    await h.settle()
    expect(h.audits).toHaveLength(3)
    expect(h.audits[2]?.client).toBe('other/2')
  })

  it('does not treat a request without an address as a change', async () => {
    const h = setup()
    h.recorder.record({ ...USE, ip: '192.0.2.1' })
    h.recorder.record({ ...USE })
    await h.settle()
    expect(h.audits).toHaveLength(1)
  })

  it('keeps credentials apart', async () => {
    const h = setup()
    h.recorder.record({ ...USE, credentialId: 'a' })
    h.recorder.record({ ...USE, credentialId: 'b' })
    await h.settle()
    expect(h.audits.map((a) => a.credentialId).toSorted()).toEqual(['a', 'b'])
  })
})
