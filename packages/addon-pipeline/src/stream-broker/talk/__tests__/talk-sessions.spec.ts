/**
 * The watch talk sessions (planning#1282 P3e-1): lease, lifetime, chunk ordering, codec branch.
 *
 * Disarm checks (each was run, the named rows went RED):
 *   - `leases.tryAcquire` always `{ok:true}` → the "second talker" rows (watch/watch,
 *     watch/webrtc, webrtc/watch) pass a second talker;
 *   - drop the `status.talking` test in `open` → the camera-reports-talking row opens a session;
 *   - `end` no longer guards on `live.ended` → "ends once" calls endTalkSession twice;
 *   - the hard timer removed → the 60 s row never ends;
 *   - `seq <= live.highest` removed → the stale row pushes a lower seq;
 *   - flushPending pushes in arrival order → the out-of-order rows push 2 before 1;
 *   - the codec test always `g711ulaw` → the decode row pushes µ-law at a camera that wants s16le.
 */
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

const open = (owner = 'u1|', sid: string | null = null) =>
  sessions.open({ deviceId: DEVICE, owner, sid })
const chunk = (n: number) => Buffer.alloc(800, n)
const settle = () => vi.advanceTimersByTimeAsync(0)
const seqs = () => intercom.frames.map((f) => f.sequenceNumber)

describe('talk lease: one talker per camera, refused not superseded', () => {
  it('refuses a second watch with busy and the seconds to the holder hard stop', async () => {
    const first = await open('u1|')
    for (let seq = 0; seq < 10; seq += 1) {
      sessions.audio(first, seq, chunk(1))
      await vi.advanceTimersByTimeAsync(1_000)
    }
    const err = await open('u2|').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TalkOpenRefusedError)
    expect(err).toMatchObject({ reason: 'busy', retryAfterS: 50 })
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

  it('refuses when the camera already reports talking, and releases the lease it took', async () => {
    intercom.status = { talking: true, ability: null }
    await expect(open()).rejects.toMatchObject({ reason: 'busy' })
    expect(leases.holderOf(DEVICE)).toBeNull()
    intercom.status = { talking: false, ability: null }
    await expect(open()).resolves.toBeDefined()
  })

  it('answers the same session for the same sid, not busy', async () => {
    const first = await open('u1|')
    const again = await open('u1|', first.sid)
    expect(again.sid).toBe(first.sid)
    expect(intercom.starts).toEqual([DEVICE])
  })

  it('does not hand a session to another principal who presents its sid', async () => {
    const first = await open('u1|')
    await expect(open('u2|', first.sid)).rejects.toMatchObject({
      reason: 'busy',
    })
    expect(sessions.find(DEVICE, first.sid, 'u2|')).toBeNull()
  })

  it('says talk-unsupported when the camera has no intercom, and frees the lease', async () => {
    intercom.status = 'throw'
    await expect(open()).rejects.toMatchObject({ reason: 'talk-unsupported' })
    expect(leases.holderOf(DEVICE)).toBeNull()
  })

  it('frees the lease when the camera refuses the talk session', async () => {
    intercom.failStart = true
    await expect(open()).rejects.toMatchObject({
      reason: 'source-unavailable',
    })
    expect(leases.holderOf(DEVICE)).toBeNull()
  })
})

describe('talk lifetime', () => {
  it('ends at 60 s even while audio keeps coming, ending the camera session once', async () => {
    const s = await open()
    for (let seq = 0; seq < 70; seq += 1) {
      sessions.audio(s, seq, chunk(1))
      await vi.advanceTimersByTimeAsync(900)
    }
    expect(intercom.ends).toEqual([DEVICE])
    expect(sessions.find(DEVICE, s.sid, 'u1|')).toBeNull()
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
    await expect(open('u2|')).resolves.toBeDefined()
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

  it('does not lose a chunk 0 that loses the race against chunk 1 at the start', async () => {
    const s = await open()
    sessions.audio(s, 1, chunk(1))
    sessions.audio(s, 0, chunk(0))
    await vi.advanceTimersByTimeAsync(200)
    expect(seqs()).toEqual([0, 1])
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
    intercom.status = { talking: false, ability: { codecs: ['adpcm'] } }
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
