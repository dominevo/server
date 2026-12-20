import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LIVE_HLS_KEEPALIVE_MS, type CamProfile } from '@dominevo/types'

import { createLiveHlsSessions, type LiveHlsSessions } from '../live-hls-sessions.js'
import type { LiveHlsLease, LiveHlsProducers } from '../live-hls-producers.js'
import { LiveHlsRing } from '../live-hls-ring.js'
import { FakeLogger } from './fake-logger.js'

const RING = { maxSegments: 3, maxBytes: 1 << 20, maxOpenSegmentBytes: 1 << 20 }

interface RigState {
  clock: number
  failNext: Error | null
  /** When set, `acquire` waits for it before handing the lease out. */
  hold: Promise<void> | null
}

interface Rig {
  readonly sessions: LiveHlsSessions
  readonly leases: { deviceId: number; profile: CamProfile; released: boolean }[]
  readonly log: FakeLogger
  readonly state: RigState
}

function rig(limits: { device?: number; owner?: number; node?: number } = {}): Rig {
  const leases: Rig['leases'] = []
  const log = new FakeLogger()
  const state: RigState = { clock: 1_000_000, failNext: null, hold: null }
  const producers: Pick<LiveHlsProducers, 'acquire'> = {
    acquire: async (deviceId, profile): Promise<LiveHlsLease> => {
      if (state.hold !== null) await state.hold
      if (state.failNext !== null) throw state.failNext
      const record = { deviceId, profile, released: false }
      leases.push(record)
      return {
        deviceId,
        profile,
        ring: new LiveHlsRing(RING),
        partTargetMs: 250,
        release: () => {
          record.released = true
        },
      }
    },
  }
  const sessions = createLiveHlsSessions({
    logger: log,
    producers,
    now: () => state.clock,
    sweepMs: 3_600_000,
    maxPerDevice: limits.device ?? 4,
    maxPerOwner: limits.owner ?? 8,
    maxPerNode: limits.node ?? 16,
  })
  return { sessions, leases, log, state }
}

const request = (client = 'nce') => ({
  profile: 'low' as const,
  intent: 'glance' as const,
  client,
})

let h: Rig
beforeEach(() => {
  h = rig()
})
afterEach(async () => {
  await h.sessions.dispose()
})

describe('live hls sessions', () => {
  it('mints a token of at least 192 bits that is not the sid', async () => {
    const s = await h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })
    expect(Buffer.from(s.token, 'base64url').length).toBeGreaterThanOrEqual(24)
    expect(s.token).not.toContain(s.sid)
    expect(h.sessions.byToken(s.token, 7)?.sid).toBe(s.sid)
  })

  it('the token dies with the session: delete releases the lease and the token stops resolving', async () => {
    const s = await h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })
    await h.sessions.close(s.sid, 'deleted')
    expect(h.sessions.byToken(s.token, 7)).toBeNull()
    expect(h.leases[0]?.released).toBe(true)
  })

  it('the token dies when the keepalive window passes without a PATCH', async () => {
    const s = await h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })
    h.state.clock += LIVE_HLS_KEEPALIVE_MS - 1
    expect(h.sessions.byToken(s.token, 7)).not.toBeNull()
    h.state.clock += 2
    expect(h.sessions.byToken(s.token, 7)).toBeNull()
    await vi.waitFor(() => expect(h.leases[0]?.released).toBe(true))
  })

  it('reading by token never counts as a keepalive; only get() does', async () => {
    const s = await h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })
    h.state.clock += 10_000
    expect(h.sessions.byToken(s.token, 7)).not.toBeNull()
    h.state.clock += 10_000
    expect(h.sessions.byToken(s.token, 7)).toBeNull()

    const t = await h.sessions.open({ deviceId: 7, owner: 'u1', request: request('phone') })
    h.state.clock += 10_000
    expect(h.sessions.get(t.sid, 7, 'u1')).not.toBeNull()
    h.state.clock += 10_000
    expect(h.sessions.byToken(t.token, 7)).not.toBeNull()
  })

  it('a token is bound to its camera, a sid to its owner', async () => {
    const s = await h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })
    expect(h.sessions.byToken(s.token, 8)).toBeNull()
    expect(h.sessions.get(s.sid, 7, 'u2')).toBeNull()
    expect(h.sessions.get(s.sid, 8, 'u1')).toBeNull()
  })

  it('a newer session of the same client supersedes the older and kills its token', async () => {
    const a = await h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })
    const b = await h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })
    expect(h.sessions.byToken(a.token, 7)).toBeNull()
    expect(h.sessions.byToken(b.token, 7)).not.toBeNull()
    expect(h.leases.map((l) => l.released)).toEqual([true, false])
  })

  it('refuses by name when a bound is spent, and logs it with the camera tag', async () => {
    const small = rig({ device: 1 })
    await small.sessions.open({ deviceId: 7, owner: 'u1', request: request('a') })
    await expect(
      small.sessions.open({ deviceId: 7, owner: 'u2', request: request('b') }),
    ).rejects.toMatchObject({ reason: 'capacity' })
    expect(small.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('capacity'),
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
    await small.sessions.dispose()
  })

  it('a failed acquire leaves no session and no reservation', async () => {
    h.state.failNext = new Error('no remux')
    await expect(h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })).rejects.toThrow(
      'no remux',
    )
    expect(h.sessions.size()).toBe(0)
    h.state.failNext = null
    await h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })
  })

  it('dispose closes every session and releases every lease', async () => {
    await h.sessions.open({ deviceId: 7, owner: 'u1', request: request('a') })
    await h.sessions.open({ deviceId: 8, owner: 'u1', request: request('b') })
    await h.sessions.dispose()
    expect(h.leases.every((l) => l.released)).toBe(true)
    expect(h.sessions.size()).toBe(0)
  })

  it('an open that is still acquiring when dispose runs releases its lease and refuses', async () => {
    let letGo: () => void = () => undefined
    h.state.hold = new Promise<void>((resolve) => {
      letGo = resolve
    })
    const pending = h.sessions.open({ deviceId: 7, owner: 'u1', request: request() })
    const refused = expect(pending).rejects.toMatchObject({ reason: 'source-unavailable' })
    await h.sessions.dispose()
    letGo()
    await refused
    expect(h.leases).toHaveLength(1)
    expect(h.leases[0]?.released).toBe(true)
    expect(h.sessions.size()).toBe(0)
    expect(h.log.warn).toHaveBeenCalledWith(
      'live hls: refused — shutting down',
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })
})
