/**
 * A stream of the live protocol as the voice of a talk session (planning#1368).
 *
 * Disarm (each was run): the login or the camera left out of `attach` -> "nobody else's"; `armRenewal`
 * left out of `attach` -> "never repeated"; no `source !== null` test in `audio` -> "a chunk that is posted"; `tooLate`
 * not asked in `pushOne` -> "waited too long"; `refusedInARow` not counted -> "takes nothing any more".
 */
import { WATCH_TALK_IDLE_MS, WATCH_TALK_MAX_MS } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TalkLeases } from '../talk-lease.js'
import {
  createTalkSessions,
  TALK_RENEW_WITHIN_MS,
  type TalkSession,
  type TalkSessions,
  type VoiceFeed,
} from '../talk-sessions.js'
import { type FakeIntercom, fakeIntercom, quietLogger } from './talk-fixtures.js'

const CAMERA = 31
const inTime = () => false
let intercom: FakeIntercom
let leases: TalkLeases
let sessions: TalkSessions
let logger: ReturnType<typeof quietLogger>

beforeEach(() => {
  vi.useFakeTimers()
  intercom = fakeIntercom()
  leases = new TalkLeases()
  logger = quietLogger()
  sessions = createTalkSessions({ logger, intercom, leases })
})
afterEach(async () => {
  await sessions.dispose()
  vi.useRealTimers()
})

const open = (sid: string | null = null) =>
  sessions.open({ deviceId: CAMERA, owner: 'login-1', sid })
const settle = () => vi.advanceTimersByTimeAsync(0)
const frame = (n: number) => Buffer.alloc(320, n)

function attached(session: TalkSession) {
  const ended = vi.fn()
  const feed = sessions.attach({ deviceId: CAMERA, sid: session.sid, owner: 'login-1', ended })
  if (typeof feed === 'string') throw new Error(feed)
  return { feed, ended }
}

/** Speaks for so long, 40 ms at a time. */
async function speak(feed: VoiceFeed, ms: number): Promise<void> {
  for (let said = 0; said < ms; said += 40) {
    feed.push(frame(1), inTime)
    await vi.advanceTimersByTimeAsync(40)
  }
}

describe('whose session a stream speaks for', () => {
  it("nobody else's, on no other camera, and all of them are answered alike", async () => {
    const { sid } = await open()
    const as = (over: { owner?: string; deviceId?: number; sid?: string }) =>
      sessions.attach({ deviceId: CAMERA, sid, owner: 'login-1', ended: vi.fn(), ...over })
    expect(as({ owner: 'login-2' })).toBe('session-gone')
    expect(as({ deviceId: 32 })).toBe('session-gone')
    expect(as({ sid: 'made-up' })).toBe('session-gone')
    expect(typeof as({})).toBe('object')
  })

  it('has one voice: a second stream is busy, and a chunk that is posted is not used', async () => {
    const session = await open()
    const { feed } = attached(session)
    expect(
      sessions.attach({ deviceId: CAMERA, sid: session.sid, owner: 'login-1', ended: vi.fn() }),
    ).toBe('busy')
    expect(sessions.audio(session, 9, frame(9))).toBe('stale')
    feed.push(frame(1), inTime)
    await settle()
    expect(intercom.frames.map((f) => f.sequenceNumber)).toEqual([0])
  })
})

describe('the voice of a stream', () => {
  it('reaches the camera in order, each frame once', async () => {
    const { feed } = attached(await open())
    for (const n of [1, 2, 3]) feed.push(frame(n), inTime)
    await settle()
    expect(intercom.frames.map((f) => Buffer.from(f.audioBase64, 'base64')[0])).toEqual([1, 2, 3])
    expect(intercom.frames.map((f) => f.sequenceNumber)).toEqual([0, 1, 2])
  })

  it('does not reach the camera when it waited too long for its turn', async () => {
    const { feed } = attached(await open())
    let late = false
    intercom.pushTalkAudio = vi.fn(async () => {
      await new Promise((done) => setTimeout(done, 400))
      late = true
      return { accepted: true }
    })
    feed.push(frame(1), inTime)
    feed.push(frame(2), () => late)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(intercom.pushTalkAudio).toHaveBeenCalledTimes(1)
  })
})

describe('how it ends', () => {
  const free = () => expect(leases.tryAcquire(CAMERA, 'webrtc')).toMatchObject({ ok: true })

  it('by the stream: the speaker is given back, and the stream is not told', async () => {
    const { feed, ended } = attached(await open())
    feed.end('stopped')
    await settle()
    expect(intercom.ended).toEqual(['camera-1'])
    expect(ended).not.toHaveBeenCalled()
    free()
  })

  it('by silence', async () => {
    const { feed, ended } = attached(await open())
    await speak(feed, 400)
    await vi.advanceTimersByTimeAsync(WATCH_TALK_IDLE_MS)
    expect(ended.mock.calls).toEqual([['idle']])
    free()
  })

  it('at the longest a talk may last, however it is kept', async () => {
    const session = await open()
    const { feed, ended } = attached(session)
    for (let at = 0; at < WATCH_TALK_MAX_MS; at += 2_000) {
      feed.push(frame(1), inTime)
      await open(session.sid)
      await vi.advanceTimersByTimeAsync(2_000)
    }
    expect(ended.mock.calls).toEqual([['hard-stop']])
    free()
  })

  it('when the gated request was never repeated', async () => {
    const { feed, ended } = attached(await open())
    await speak(feed, TALK_RENEW_WITHIN_MS + 1_000)
    expect(ended.mock.calls).toEqual([['not-renewed']])
    free()
  })

  it('when the gated request is not repeated, and not before', async () => {
    const session = await open()
    const { feed, ended } = attached(session)
    await speak(feed, TALK_RENEW_WITHIN_MS - 1_000)
    await open(session.sid)
    await speak(feed, TALK_RENEW_WITHIN_MS - 1_000)
    expect(ended).not.toHaveBeenCalled()
    await speak(feed, 2_000)
    expect(ended.mock.calls).toEqual([['not-renewed']])
    free()
  })

  it('when it is deleted by its request', async () => {
    const session = await open()
    const { ended } = attached(session)
    await sessions.close(session, 'deleted')
    expect(ended.mock.calls).toEqual([['deleted']])
    free()
  })

  it('when the camera takes nothing any more', async () => {
    const { feed, ended } = attached(await open())
    intercom.pushTalkAudio = async () => ({ accepted: false })
    await speak(feed, 960)
    expect(ended).not.toHaveBeenCalled()
    await speak(feed, 80)
    expect(ended.mock.calls).toEqual([['camera-lost']])
    free()
  })

  it('leaves no session id in the log', async () => {
    const session = await open()
    const { feed } = attached(session)
    feed.end('stopped')
    await settle()
    const said = JSON.stringify(
      [logger.info, logger.warn, logger.debug].map((l) => vi.mocked(l).mock.calls),
    )
    expect(said).toContain('session ended')
    expect(said).not.toContain(session.sid)
  })
})
