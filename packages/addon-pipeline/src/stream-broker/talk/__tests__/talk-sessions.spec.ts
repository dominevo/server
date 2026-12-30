/**
 * The watch talk sessions (planning#1282 P3e-1): lease, lifetime, chunk ordering, codec branch.
 *
 * Disarm checks (each was run, the named rows went RED):
 *   - `leases.tryAcquire` always `{ok:true}` → the "second talker" rows (watch/watch,
 *     watch/webrtc, webrtc/watch) pass a second talker;
 *   - the `session-gone` refusal in `open` removed → the rows of "a session that is over" open one;
 *   - only a session with a stream counted in `refusedByCamera` → "of a watch too";
 *   - `open` refuses on a status that says `talking` → "asks the camera" is refused;
 *   - `end` no longer guards on `live.ended` → "ends once" calls endTalkSession twice;
 *   - the hard timer removed → the 60 s row never ends;
 *   - `seq <= live.highest` removed → the stale row pushes a lower seq;
 *   - flushPending pushes in arrival order → the out-of-order rows push 2 before 1;
 *   - the codec test always `g711ulaw` → the decode row pushes µ-law at a camera that wants s16le.
 */
import { TALK_REFUSED_IN_A_ROW_MAX } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TalkLeases } from '../talk-lease.js'
import { TalkOpenRefusedError, createTalkSessions, type TalkSessions } from '../talk-sessions.js'
import { fakeIntercom, quietLogger, type FakeIntercom } from './talk-fixtures.js'

const DEVICE = 31
let intercom: FakeIntercom
let leases: TalkLeases
let sessions: TalkSessions

beforeEach(() => {
  vi.useFakeTimers()
  intercom = fakeIntercom()
  leases = new TalkLeases()
  sessions = createTalkSessions({ logger: quietLogger(), intercom, leases })
})

afterEach(async () => {
  await sessions.dispose()
  vi.useRealTimers()
})

const open = (owner = 'login-1', sid: string | null = null) =>
  sessions.open({ deviceId: DEVICE, owner, sid })
const chunk = (n: number) => Buffer.alloc(800, n)
const settle = () => vi.advanceTimersByTimeAsync(0)
const seqs = () => intercom.frames.map((f) => f.sequenceNumber)

describe('talk lease: one talker per camera, refused not superseded', () => {
  it('refuses a second watch with busy and the seconds to the holder hard stop', async () => {
    const first = await open('login-1')
    for (let seq = 0; seq < 10; seq += 1) {
      sessions.audio(first, seq, chunk(1))
      await vi.advanceTimersByTimeAsync(1_000)
    }
    const err = await open('login-2').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TalkOpenRefusedError)
    expect(err).toMatchObject({ reason: 'busy', retryAfterS: 590 })
    expect(intercom.starts).toEqual([DEVICE])
  })

  it('refuses a watch while the WebRTC talk-back holds the camera', async () => {
    leases.tryAcquire(DEVICE, 'webrtc')
    await expect(open()).rejects.toMatchObject({ reason: 'busy' })
    expect(intercom.starts).toEqual([])
  })

  it('refuses a WebRTC talk-back while a watch holds the camera', async () => {
    await open()
    const verdict = leases.tryAcquire(DEVICE, 'webrtc')
    expect(verdict).toMatchObject({ ok: false, holder: 'watch' })
  })

  it('answers the same session for the same sid, not busy', async () => {
    const first = await open('login-1')
    const again = await open('login-1', first.sid)
    expect(again.sid).toBe(first.sid)
    expect(intercom.starts).toEqual([DEVICE])
  })

  it('does not hand a session to another principal who presents its sid', async () => {
    const first = await open('login-1')
    await expect(open('login-2', first.sid)).rejects.toMatchObject({ reason: 'session-gone' })
    await expect(open('login-2')).rejects.toMatchObject({ reason: 'busy' })
    expect(sessions.find(DEVICE, first.sid, 'login-2')).toBeNull()
  })

  it('frees the lease when the camera refuses the talk session', async () => {
    intercom.failStart = true
    await expect(open()).rejects.toMatchObject({
      reason: 'source-unavailable',
    })
    expect(leases.holderOf(DEVICE)).toBeNull()
  })
})

describe('a talker the broker does not know of', () => {
  it('is not cut off: busy, and nothing of the camera is ended', async () => {
    intercom.taken = true
    await expect(open()).rejects.toMatchObject({ reason: 'busy' })
    expect(intercom.ended).toEqual([])
    expect(leases.holderOf(DEVICE)).toBeNull()
  })

  it('names its own camera session with every chunk and at its end', async () => {
    const s = await open()
    sessions.audio(s, 0, chunk(1))
    await settle()
    await sessions.close(s, 'deleted')
    expect(intercom.frames.map((f) => f.sessionId)).toEqual(['camera-1'])
    expect(intercom.ended).toEqual(['camera-1'])
  })
})

describe('talk lifetime', () => {
  it('ends at 10 min even while audio keeps coming, ending the camera session once', async () => {
    const s = await open()
    for (let seq = 0; seq < 670; seq += 1) {
      sessions.audio(s, seq, chunk(1))
      await vi.advanceTimersByTimeAsync(900)
    }
    expect(intercom.ends).toEqual([DEVICE])
    expect(sessions.find(DEVICE, s.sid, 'login-1')).toBeNull()
    expect(leases.holderOf(DEVICE)).toBeNull()
  })

  it('ends 5 s after the last audio, and not before', async () => {
    const s = await open()
    sessions.audio(s, 0, chunk(1))
    await vi.advanceTimersByTimeAsync(4_900)
    expect(intercom.ends).toEqual([])
    await vi.advanceTimersByTimeAsync(200)
    expect(intercom.ends).toEqual([DEVICE])
  })

  it('ends 5 s after the start when no audio ever comes', async () => {
    await open()
    await vi.advanceTimersByTimeAsync(5_100)
    expect(intercom.ends).toEqual([DEVICE])
  })

  it('ends once however it is closed, and a delete after that is a no-op', async () => {
    const s = await open()
    await sessions.close(s, 'deleted')
    await sessions.close(s, 'deleted')
    await vi.advanceTimersByTimeAsync(70_000)
    expect(intercom.ends).toEqual([DEVICE])
  })

  it('lets a new talker in once the session ended', async () => {
    const s = await open()
    await sessions.close(s, 'deleted')
    await expect(open('login-2')).resolves.toBeDefined()
  })
})

describe('talk chunk ordering', () => {
  it('pushes in order and drops a seq not above the highest pushed', async () => {
    const s = await open()
    sessions.audio(s, 0, chunk(0))
    await vi.advanceTimersByTimeAsync(200)
    expect(sessions.audio(s, 1, chunk(1))).toBe('queued')
    expect(sessions.audio(s, 1, chunk(1))).toBe('stale')
    expect(sessions.audio(s, 0, chunk(0))).toBe('stale')
    await settle()
    expect(seqs()).toEqual([0, 1])
  })

  it('pushes two out-of-order concurrent chunks both, in seq order', async () => {
    const s = await open()
    sessions.audio(s, 0, chunk(0))
    await vi.advanceTimersByTimeAsync(200)
    sessions.audio(s, 2, chunk(2))
    sessions.audio(s, 1, chunk(1))
    await settle()
    expect(seqs()).toEqual([0, 1, 2])
  })

  it('holds a chunk ahead of a gap at most 150 ms, then pushes what it has', async () => {
    const s = await open()
    sessions.audio(s, 0, chunk(0))
    await vi.advanceTimersByTimeAsync(200)
    expect(sessions.audio(s, 2, chunk(2))).toBe('held')
    await vi.advanceTimersByTimeAsync(100)
    expect(seqs()).toEqual([0])
    await vi.advanceTimersByTimeAsync(100)
    expect(seqs()).toEqual([0, 2])
    expect(sessions.audio(s, 1, chunk(1))).toBe('stale')
  })

  it('pushes a held burst in seq order when the gap never fills', async () => {
    const s = await open()
    sessions.audio(s, 0, chunk(0))
    await vi.advanceTimersByTimeAsync(200)
    sessions.audio(s, 4, chunk(4))
    sessions.audio(s, 2, chunk(2))
    sessions.audio(s, 3, chunk(3))
    await vi.advanceTimersByTimeAsync(200)
    expect(seqs()).toEqual([0, 2, 3, 4])
  })

  it('pushes the first chunk of a session at once, with no hold', async () => {
    const s = await open()
    expect(sessions.audio(s, 0, chunk(0))).toBe('queued')
    await settle()
    expect(seqs()).toEqual([0])
  })

  it('pushes a first chunk that is not seq 0 at once too', async () => {
    const s = await open()
    expect(sessions.audio(s, 3, chunk(3))).toBe('queued')
    await settle()
    expect(seqs()).toEqual([3])
  })

  it('does not let a duplicate or stale chunk keep the session alive', async () => {
    const s = await open()
    sessions.audio(s, 0, chunk(0))
    await vi.advanceTimersByTimeAsync(3_000)
    sessions.audio(s, 0, chunk(0))
    await vi.advanceTimersByTimeAsync(2_100)
    expect(intercom.ends).toEqual([DEVICE])
  })
})

describe('talk codec', () => {
  it('passes g711 µ-law through when the camera accepts it', async () => {
    const s = await open()
    sessions.audio(s, 0, Buffer.from([0xff, 0x7f]))
    await vi.advanceTimersByTimeAsync(200)
    expect(intercom.frames[0]).toMatchObject({
      codec: 'g711ulaw',
      sampleRate: 8000,
      channels: 1,
    })
    expect(Buffer.from(intercom.frames[0]?.audioBase64 ?? '', 'base64')).toEqual(
      Buffer.from([0xff, 0x7f]),
    )
  })

  it('decodes to s16le 8 kHz mono for a camera that does not list g711ulaw', async () => {
    intercom.status = { ability: { codecs: ['adpcm'] } }
    const s = await open()
    sessions.audio(s, 0, Buffer.from([0xff, 0x00]))
    await vi.advanceTimersByTimeAsync(200)
    const frame = intercom.frames[0]
    expect(frame).toMatchObject({
      codec: 's16le',
      sampleRate: 8000,
      channels: 1,
    })
    const pcm = Buffer.from(frame?.audioBase64 ?? '', 'base64')
    // 0xff is µ-law silence (0); 0x00 is the most negative sample (-32124).
    expect([pcm.readInt16LE(0), pcm.readInt16LE(2)]).toEqual([0, -32124])
  })

  it('decodes when the ability is not yet known', async () => {
    intercom.status = null
    const s = await open()
    sessions.audio(s, 0, Buffer.from([0xff]))
    await vi.advanceTimersByTimeAsync(200)
    expect(intercom.frames[0]?.codec).toBe('s16le')
  })
})

/** A provider call that never answers. */
const never = (): Promise<never> => new Promise<never>(() => undefined)

describe('a talk that is over and waits for the end of the camera', () => {
  it('is busy for a second, and a talk that goes on is busy for its rest', async () => {
    const first = await open('login-1')
    expect(await open('login-2').catch((e: unknown) => e)).toMatchObject({ retryAfterS: 600 })
    let cameraEnded = (): void => {}
    const { endTalkSession } = intercom
    intercom.endTalkSession = () => new Promise<void>((resolve) => (cameraEnded = resolve))
    const closing = sessions.close(first, 'deleted')
    await settle()
    const refused = await open('login-2').catch((e: unknown) => e)
    expect(refused).toMatchObject({ reason: 'busy', retryAfterS: 1 })
    expect(leases.holderOf(DEVICE)).toBe('watch')
    cameraEnded()
    await closing
    intercom.endTalkSession = endTalkSession
    await open('login-2')
    // The next talk is not on its way out.
    expect(await open('login-1').catch((e: unknown) => e)).toMatchObject({ retryAfterS: 600 })
  })

  it('a late word of an earlier lease does not mark the one that is held now', () => {
    const endsAt = Date.now() + 600_000
    const first = leases.tryAcquire(DEVICE, 'watch', endsAt)
    leases.release(DEVICE, 'watch')
    leases.tryAcquire(DEVICE, 'watch', endsAt)
    if (first.ok) first.lettingGo()
    expect(leases.tryAcquire(DEVICE, 'webrtc')).toMatchObject({ ok: false, retryAfterS: 600 })
  })
})

describe('a hung provider cannot hold the lease', () => {
  it('frees the lease when endTalkSession hangs', async () => {
    const s = await open()
    intercom.endTalkSession = never
    const closing = sessions.close(s, 'deleted')
    await vi.advanceTimersByTimeAsync(5_100)
    await closing
    expect(leases.holderOf(DEVICE)).toBeNull()
  })

  it('refuses source-unavailable and frees the lease when startTalkSession hangs', async () => {
    let land = (_session: string): void => {}
    intercom.startTalkSession = () => new Promise<string>((resolve) => (land = resolve))
    const opened = open().catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(5_100)
    expect(await opened).toMatchObject({ reason: 'source-unavailable', retryAfterS: 5 })
    expect(leases.holderOf(DEVICE)).toBeNull()
    // Nothing to end yet: an end now could only reach another talker. It lands late, and is ended.
    expect(intercom.ended).toEqual([])
    land('late')
    await settle()
    expect(intercom.ended).toEqual(['late'])
  })

  it('refuses source-unavailable and frees the lease when getStatus hangs', async () => {
    intercom.getStatus = never
    const opened = open().catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(5_100)
    expect(await opened).toMatchObject({ reason: 'source-unavailable' })
    expect(leases.holderOf(DEVICE)).toBeNull()
    expect(intercom.starts).toEqual([])
  })

  it('frees the lease when a push hangs and the session ends', async () => {
    const s = await open()
    intercom.pushTalkAudio = never
    sessions.audio(s, 0, chunk(0))
    await vi.advanceTimersByTimeAsync(5_000)
    await vi.advanceTimersByTimeAsync(11_000)
    expect(intercom.ends).toEqual([DEVICE])
    expect(leases.holderOf(DEVICE)).toBeNull()
  })

  it('does not let one hung push stall the chunks behind it', async () => {
    const s = await open()
    const real = intercom.pushTalkAudio
    intercom.pushTalkAudio = (frame) => (frame.sequenceNumber === 0 ? never() : real(frame))
    sessions.audio(s, 0, chunk(0))
    sessions.audio(s, 1, chunk(1))
    await vi.advanceTimersByTimeAsync(4_000)
    sessions.audio(s, 2, chunk(2))
    expect(seqs()).toEqual([])
    await vi.advanceTimersByTimeAsync(1_500)
    expect(seqs()).toEqual([1, 2])
  })

  it('ends the camera session of an open still in flight when the broker shuts down', async () => {
    let release: () => void = () => undefined
    intercom.startTalkSession = (deviceId) =>
      new Promise<string>((resolve) => {
        release = () => {
          intercom.starts.push(deviceId)
          resolve('camera-1')
        }
      })
    const opened = open().catch((e: unknown) => e)
    await settle()
    const disposing = sessions.dispose()
    release()
    await disposing
    expect(await opened).toMatchObject({ reason: 'source-unavailable' })
    expect(intercom.ends).toEqual([DEVICE])
    expect(leases.holderOf(DEVICE)).toBeNull()
  })
})

describe('the intercom binding and the camera status', () => {
  it('says talk-unsupported only when there is no intercom binding', async () => {
    intercom.bound = false
    await expect(open()).rejects.toMatchObject({ reason: 'talk-unsupported' })
    expect(leases.holderOf(DEVICE)).toBeNull()
  })

  it('maps an unreadable binding to source-unavailable with a retry', async () => {
    intercom.bound = 'throw'
    await expect(open()).rejects.toMatchObject({ reason: 'source-unavailable', retryAfterS: 5 })
  })

  it('maps a getStatus failure to source-unavailable with a retry, not talk-unsupported', async () => {
    intercom.status = 'throw'
    await expect(open()).rejects.toMatchObject({ reason: 'source-unavailable', retryAfterS: 5 })
    expect(leases.holderOf(DEVICE)).toBeNull()
  })
})

describe('a session that is over', () => {
  it('is not replaced by a new one when its request is repeated', async () => {
    const { sid } = await open()
    await vi.advanceTimersByTimeAsync(5_100)
    expect(intercom.ends).toEqual([DEVICE])
    await expect(open('login-1', sid)).rejects.toMatchObject({ reason: 'session-gone' })
    await expect(open('login-1', 'made-up')).rejects.toMatchObject({ reason: 'session-gone' })
    expect(intercom.starts).toEqual([DEVICE])
    expect(leases.holderOf(DEVICE)).toBeNull()
  })

  it('leaves the session that came after it alone', async () => {
    const first = await open()
    await sessions.close(first, 'deleted')
    const second = await open()
    await expect(open('login-1', first.sid)).rejects.toMatchObject({ reason: 'session-gone' })
    expect(sessions.find(DEVICE, second.sid, 'login-1')).toBe(second)
  })
})

describe('a camera that takes nothing any more', () => {
  it('ends the session of a watch too, by its id, and its next chunk finds none', async () => {
    const session = await open()
    vi.spyOn(intercom, 'pushTalkAudio').mockResolvedValue({ accepted: false })
    for (let seq = 0; seq < TALK_REFUSED_IN_A_ROW_MAX - 1; seq += 1) {
      sessions.audio(session, seq, Buffer.alloc(800))
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(intercom.ended).toEqual([])
    sessions.audio(session, TALK_REFUSED_IN_A_ROW_MAX - 1, Buffer.alloc(800))
    await vi.advanceTimersByTimeAsync(0)
    expect(intercom.ended).toEqual(['camera-1'])
    expect(sessions.find(DEVICE, session.sid, 'login-1')).toBeNull()
    await expect(open()).resolves.toBeDefined()
  })
})

describe('who decides that the speaker is taken', () => {
  const reports = (talking: boolean) => ({ talking, ability: null })

  it('asks the camera, whatever its status reports', async () => {
    intercom.status = reports(true)
    await expect(open()).resolves.toBeDefined()
    expect(intercom.starts).toEqual([DEVICE])
  })

  it('is busy when the provider says so, whatever the status reports', async () => {
    intercom.status = reports(false)
    intercom.taken = true
    await expect(open()).rejects.toMatchObject({ reason: 'busy' })
  })
})

describe('a lost 201', () => {
  it('hands the same owner its open session again when it asks without a sid', async () => {
    const first = await open('login-1')
    const again = await open('login-1')
    expect(again.sid).toBe(first.sid)
    expect(intercom.starts).toEqual([DEVICE])
  })

  it('still refuses another owner busy', async () => {
    await open('login-1')
    await expect(open('login-2')).rejects.toMatchObject({ reason: 'busy' })
  })
})
