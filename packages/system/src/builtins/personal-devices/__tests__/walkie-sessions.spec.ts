import { WALKIE_ATTACH_MS, WALKIE_FRAME_BYTES, WALKIE_IDLE_MS, WALKIE_MAX_MS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { WalkieSessions, type WalkieEvent } from '../walkie/walkie-sessions.js'
import { spyLogger } from './push-test-support.js'

function rig() {
  let clock = 1_000
  let n = 0
  const logger = spyLogger()
  const sessions = new WalkieSessions({
    now: () => clock,
    newId: () => `s${++n}`,
    logger,
  })
  const frame = (fill = 1) => Buffer.alloc(WALKIE_FRAME_BYTES, fill)
  const open = (deviceId = 1, targetId = 9) => {
    const result = sessions.open({
      sender: { deviceId, name: 'Phone' },
      target: { kind: 'device', deviceId: targetId },
      receivers: [targetId],
    })
    if (result.kind !== 'opened') throw new Error('expected the floor')
    return result.session
  }
  return {
    sessions,
    logger,
    frame,
    open,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

describe('walkie sender', () => {
  it('a device that already holds a floor cannot take a second one, on any target', () => {
    const { sessions, open, logger } = rig()
    open(1, 9)
    const second = sessions.open({
      sender: { deviceId: 1, name: 'Phone' },
      target: { kind: 'device', deviceId: 8 },
      receivers: [8],
    })
    expect(second.kind).toBe('busy')
    expect(logger.info).toHaveBeenCalledWith(
      'walkie refused: the sender already holds a floor',
      expect.objectContaining({ tags: { deviceId: 1 } }),
    )
  })

  it('the sender floor is free again once the session ended', () => {
    const { sessions, open } = rig()
    const session = open(1, 9)
    sessions.end(session.id, 'released')
    expect(open(1, 8).id).not.toBe(session.id)
  })

  it('only one sender socket attaches to a session', () => {
    const { sessions, open } = rig()
    const session = open()
    expect(sessions.attachSender(session.id)).toBe(true)
    expect(sessions.attachSender(session.id)).toBe(false)
  })

  it('a revoked listen token never opens a listener', () => {
    const { sessions, open } = rig()
    const session = open(1, 9)
    sessions.issueListenToken(session.id, 9, 'lt')
    sessions.revokeListenToken(session.id, 'lt')
    expect(sessions.redeemListenToken(session.id, 'lt')).toBeNull()
  })
})

describe('walkie floor', () => {
  it('holds one floor per target: a second start on a held target is busy, another target is free', () => {
    const { sessions, open } = rig()
    open(1, 9)
    expect(
      sessions.open({
        sender: { deviceId: 2, name: 'Other' },
        target: { kind: 'device', deviceId: 9 },
        receivers: [9],
      }),
    ).toEqual({ kind: 'busy' })
    expect(
      sessions.open({
        sender: { deviceId: 2, name: 'Other' },
        target: { kind: 'device', deviceId: 8 },
        receivers: [8],
      }).kind,
    ).toBe('opened')
  })

  it('frees the floor when the session ends', () => {
    const { sessions, open } = rig()
    const first = open(1, 9)
    sessions.end(first.id, 'released')
    expect(open(2, 9).id).not.toBe(first.id)
  })

  it('logs a busy refusal with the sender device tag', () => {
    const { sessions, open, logger } = rig()
    open(1, 9)
    sessions.open({
      sender: { deviceId: 2, name: 'Other' },
      target: { kind: 'device', deviceId: 9 },
      receivers: [9],
    })
    expect(logger.info).toHaveBeenCalledWith(
      'walkie refused: the floor is held',
      expect.objectContaining({ tags: { deviceId: 2 } }),
    )
  })
})

describe('walkie replay ring', () => {
  it('keeps at most 150 frames, the newest, and the whole transmission while it is short', () => {
    const { sessions, open, frame } = rig()
    const short = open(1, 9)
    for (let i = 0; i < 10; i += 1) sessions.pushFrame(short.id, frame(i))
    expect(sessions.listen(short.id, () => undefined)?.replay.map((f) => f[0])).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ])
    const long = open(2, 8)
    for (let i = 0; i < 200; i += 1) sessions.pushFrame(long.id, frame(i % 250))
    const replay = sessions.listen(long.id, () => undefined)?.replay ?? []
    expect(replay).toHaveLength(150)
    expect(replay[0]?.[0]).toBe(50)
  })

  it('drops a message that is not one 160-byte frame, and says so', () => {
    const { sessions, open, logger } = rig()
    const session = open()
    expect(sessions.pushFrame(session.id, Buffer.alloc(80))).toBe(false)
    expect(sessions.listen(session.id, () => undefined)?.replay).toHaveLength(0)
    expect(logger.warn).toHaveBeenCalled()
  })

  it('streams live frames to a listener and tells it how the session ended', () => {
    const { sessions, open, frame } = rig()
    const session = open()
    const seen: WalkieEvent[] = []
    sessions.listen(session.id, (event) => seen.push(event))
    sessions.pushFrame(session.id, frame(7))
    sessions.end(session.id, 'released')
    expect(seen.map((e) => e.kind)).toEqual(['frame', 'ended'])
    expect(seen[1]).toEqual({ kind: 'ended', reason: 'released' })
  })
})

describe('walkie clocks', () => {
  it('ends idle after 3 s without a frame, and a frame resets the clock', () => {
    const { sessions, open, frame, advance } = rig()
    const session = open()
    advance(WALKIE_IDLE_MS - 1)
    sessions.pushFrame(session.id, frame())
    advance(WALKIE_IDLE_MS - 1)
    sessions.sweep()
    expect(sessions.endReason(session.id)).toBeNull()
    advance(1)
    sessions.sweep()
    expect(sessions.endReason(session.id)).toBe('idle')
  })

  it('ends max after 60 s even while frames keep coming', () => {
    const { sessions, open, frame, advance } = rig()
    const session = open()
    for (let t = 0; t < WALKIE_MAX_MS; t += 1_000) {
      advance(1_000)
      sessions.pushFrame(session.id, frame())
      sessions.sweep()
    }
    expect(sessions.endReason(session.id)).toBe('max')
  })

  it('a session that never sends is idle after the attach grace, not after 3 s', () => {
    const { sessions, open, advance } = rig()
    const session = open()
    advance(WALKIE_ATTACH_MS - 1)
    sessions.sweep()
    expect(sessions.endReason(session.id)).toBeNull()
    advance(1)
    sessions.sweep()
    expect(sessions.endReason(session.id)).toBe('idle')
  })

  it('a slow wake keeps the floor: the first frame 4 s after open is heard, then the 3 s rule applies', () => {
    const { sessions, open, advance, frame } = rig()
    const session = open()
    advance(4_000)
    sessions.sweep()
    expect(sessions.endReason(session.id)).toBeNull()
    expect(sessions.pushFrame(session.id, frame())).toBe(true)
    advance(WALKIE_IDLE_MS)
    sessions.sweep()
    expect(sessions.endReason(session.id)).toBe('idle')
  })

  it('a revoked device ends the sessions it sends or is woken in', () => {
    const { sessions, open } = rig()
    const session = open(1, 9)
    sessions.revoke(9)
    expect(sessions.endReason(session.id)).toBe('revoked')
  })
})

describe('walkie listen token', () => {
  it('works once, for the receiver it was issued to', () => {
    const { sessions, open } = rig()
    const session = open(1, 9)
    sessions.issueListenToken(session.id, 9, 'tok')
    expect(sessions.redeemListenToken(session.id, 'tok')).toBe(9)
    expect(sessions.redeemListenToken(session.id, 'tok')).toBeNull()
  })

  it('a wrong token is refused and burns nothing else', () => {
    const { sessions, open } = rig()
    const session = open(1, 9)
    sessions.issueListenToken(session.id, 9, 'tok')
    expect(sessions.redeemListenToken(session.id, 'nope')).toBeNull()
    expect(sessions.redeemListenToken(session.id, 'tok')).toBe(9)
  })
})
