/**
 * The session store's concurrency rules (planning#1282 review):
 *   - two overlapping lease replacements on one sid leave exactly ONE lease held (no leak);
 *   - parallel opens cannot overshoot a capacity bound, because a slot is reserved before the
 *     producer is awaited;
 *   - one owner is bounded across cameras whatever client strings it invents.
 *
 * Disarm: drop `serial(...)` in renegotiate/reacquire → the leak rows fail; count `reserved` out
 * of the bounds → the overshoot rows fail; drop the owner bound → the owner row fails.
 */
import type { IScopedLogger, WatchLiveSessionRequest } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'

import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../../stream-broker/egress-transcode-manager.js'
import { JpegFramePlane } from '../jpeg-frame-plane.js'
import { createWatchLiveSessions } from '../watch-live-sessions.js'

function logger(): IScopedLogger {
  const l = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
  } as unknown as IScopedLogger
  return l
}

interface Pending {
  readonly request: JpegFrameRequest
  readonly plane: JpegFramePlane
  readonly key: string
  resolve(): void
}

/** An `acquire` whose answers the test releases one by one, so overlaps are deterministic. */
function rig(
  options: Parameters<typeof createWatchLiveSessions>[0] extends infer D ? Partial<D> : never = {},
) {
  const pending: Pending[] = []
  const acquired: string[] = []
  const released: string[] = []
  let n = 0
  const sessions = createWatchLiveSessions({
    logger: logger(),
    sweepMs: 60_000,
    acquire: (request) =>
      new Promise<JpegFrameHandle>((resolve) => {
        const key = `k${String((n += 1))}`
        const plane = new JpegFramePlane()
        acquired.push(key)
        pending.push({ request, plane, key, resolve: () => resolve({ pipelineKey: key, plane }) })
      }),
    release: async (key) => {
      released.push(key)
    },
    ...options,
  })
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      for (const p of pending.splice(0)) p.resolve()
      await new Promise((r) => setTimeout(r, 0))
    }
  }
  const held = (): string[] => acquired.filter((k) => !released.includes(k))
  return { sessions, pending, acquired, released, settle, held }
}

const req = (client: string): WatchLiveSessionRequest => ({
  client,
  slot: 'mid',
  w: 320,
  fps: 2,
  intent: 'play',
})

async function openOne(r: ReturnType<typeof rig>, client = 'c', deviceId = 7, owner = 'u1') {
  const opened = r.sessions.open({ deviceId, owner, request: req(client) })
  await r.settle()
  return opened
}

describe('lease replacement is serial per session', () => {
  it('two overlapping renegotiations leave exactly one lease held', async () => {
    const r = rig()
    const session = await openOne(r)
    const a = r.sessions.renegotiate(session, { w: 480 })
    const b = r.sessions.renegotiate(session, { fps: 4 })
    await r.settle()
    await Promise.all([a, b])
    expect(r.held()).toEqual([session.lease.pipelineKey])
    expect(session.width).toBe(480)
    expect(session.fps).toBe(4)
  })

  it('two overlapping reacquires replace the dead producer once', async () => {
    const r = rig()
    const session = await openOne(r)
    session.lease.plane.end('exit')
    const a = r.sessions.reacquire(session)
    const b = r.sessions.reacquire(session)
    await r.settle()
    await Promise.all([a, b])
    expect(r.acquired).toHaveLength(2)
    expect(r.held()).toEqual([session.lease.pipelineKey])
  })

  it('releases a lease acquired for a session that closed meanwhile', async () => {
    const r = rig()
    const session = await openOne(r)
    const renegotiated = r.sessions.renegotiate(session, { w: 480 })
    await Promise.resolve()
    await r.sessions.close(session.sid, 'deleted')
    await r.settle()
    await renegotiated
    expect(r.held()).toEqual([])
  })
})

describe('capacity cannot be overshot by parallel opens', () => {
  it('holds the per-camera bound while the producers are still being awaited', async () => {
    const r = rig({ maxPerDevice: 2 })
    const opens = ['a', 'b', 'c', 'd'].map((client) =>
      r.sessions.open({ deviceId: 7, owner: 'u1', request: req(client) }).then(
        () => 'ok',
        (e: unknown) => (e instanceof Error ? e.name : 'err'),
      ),
    )
    await r.settle()
    const outcomes = await Promise.all(opens)
    expect(outcomes.filter((o) => o === 'ok')).toHaveLength(2)
    expect(r.sessions.size()).toBe(2)
  })

  it('holds the per-node bound the same way', async () => {
    const r = rig({ maxPerNode: 2 })
    const opens = [1, 2, 3].map((deviceId) =>
      r.sessions.open({ deviceId, owner: `u${String(deviceId)}`, request: req('c') }).then(
        () => 'ok',
        () => 'refused',
      ),
    )
    await r.settle()
    expect((await Promise.all(opens)).filter((o) => o === 'ok')).toHaveLength(2)
  })

  it('frees the reservation when the producer cannot be had', async () => {
    let fail = true
    const r = rig({
      maxPerDevice: 1,
      acquire: async () => {
        if (fail) throw new Error('no producer')
        return { pipelineKey: 'k', plane: new JpegFramePlane() }
      },
    })
    await expect(r.sessions.open({ deviceId: 7, owner: 'u1', request: req('a') })).rejects.toThrow(
      'no producer',
    )
    fail = false
    await expect(
      r.sessions.open({ deviceId: 7, owner: 'u1', request: req('a') }),
    ).resolves.toBeDefined()
  })
})

describe('one owner is bounded across cameras', () => {
  it('refuses a ninth session of one caller whatever client strings it picks', async () => {
    const r = rig()
    for (let i = 0; i < 8; i++) await openOne(r, `client-${String(i)}`, 100 + i, 'u1')
    const ninth = expect(
      r.sessions.open({ deviceId: 200, owner: 'u1', request: req('client-9') }),
    ).rejects.toMatchObject({ reason: 'capacity' })
    await r.settle()
    await ninth
    const other = openOne(r, 'x', 201, 'u2')
    await expect(other).resolves.toBeDefined()
  })

  it('lets a reconnect of the same client replace its own session at the bound', async () => {
    const r = rig()
    for (let i = 0; i < 8; i++) await openOne(r, `client-${String(i)}`, 100 + i, 'u1')
    await expect(openOne(r, 'client-0', 100, 'u1')).resolves.toBeDefined()
    expect(r.sessions.size()).toBe(8)
  })
})
