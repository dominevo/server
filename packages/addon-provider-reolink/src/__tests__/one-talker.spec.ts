/**
 * One talker per camera, whichever way the voice comes in (planning#1368, D1326).
 *
 * Disarm (each was run): no `speaker.take` in `startTalkSession` -> "is refused"; no session id check in
 * `pushTalkAudio` / `closeRawTalk` -> "cannot be fed or ended"; no `turn.release` -> "is free";
 * nothing published when a start failed -> "says that nobody talks".
 */
import { type InferNativeProvider, type intercomCapability, SpeakerHold } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReolinkCamera } from '../reolink-camera.js'

type Intercom = InferNativeProvider<typeof intercomCapability>

const camera = vi.hoisted(() => ({
  fed: 0,
  open: 0,
  ends: 0,
  fails: false,
  hangs: false,
  talking: false,
}))
vi.mock('../intercom-session.js', () => ({
  ReolinkIntercomSession: class {
    isOpen = false
    sampleRate = 8000
    closed = false
    ability = { codecs: ['adpcm'], sampleRate: 8000, duplex: 'half', maxBacklogMs: 200 }
    async start() {
      if (camera.fails) throw new Error('camera refused')
      this.isOpen = true
      camera.open += 1
    }
    async stop() {
      this.isOpen = false
      this.closed = true
      camera.ends += 1
      if (camera.hangs) await new Promise(() => {})
    }
    feedPcm() {
      camera.fed += 1
    }
  },
}))
vi.mock('../intercom-webrtc-peer.js', () => ({
  WeriftIntercomPeer: class {
    onOpusFrame() {}
    async createOffer() {
      return { sdp: 'v=0' }
    }
    async close() {}
  },
}))

const ID = 31
const quiet = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const logger = { ...quiet, withTags: () => logger, child: () => logger }

/** The camera without its network: only what the intercom touches. */
function intercomOf(): Intercom {
  let provider: Intercom | null = null
  const subject = Object.assign(Object.create(ReolinkCamera.prototype), {
    intercomRegistered: false,
    lensOwns: () => true,
    getProbeFlags: () => ({ hasIntercom: true }),
    getChannel: () => 0,
    config: { get: () => undefined },
    intercomOrchestrator: null,
    intercomRawSession: null,
    speaker: new SpeakerHold(),
    publishIntercomState: (talking: boolean) => {
      camera.talking = talking
    },
    ensureApi: async () => ({}),
    resolveAudioCodecApi: () => ({
      createDecodeSession: async () => ({ sessionId: 'c', nodeId: 'n' }),
      closeSession: async () => {},
    }),
    ctx: {
      logger,
      registerNativeCap: (_cap: unknown, given: Intercom) => {
        provider = given
      },
    },
  })
  Object.defineProperty(subject, 'id', { value: ID })
  Object.defineProperty(subject, 'disabled', { value: false })
  Object.defineProperty(subject, 'isBattery', { value: false })
  Reflect.get(ReolinkCamera.prototype, 'registerIntercomIfSupported').call(subject)
  if (provider === null) throw new Error('no intercom registered')
  return provider
}
const frame = (sessionId: string, sequenceNumber: number) =>
  ({
    ...{ deviceId: ID, sessionId, sequenceNumber },
    ...{ audioBase64: 'AAAA', codec: 's16le' as const, sampleRate: 8000, channels: 1 },
  }) as const

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(camera, { fed: 0, open: 0, ends: 0, fails: false, hangs: false, talking: false })
})
afterEach(() => vi.useRealTimers())

describe('a camera with one speaker', () => {
  const talk = (i: Intercom) => i.startTalkSession({ deviceId: ID })
  const webrtc = (i: Intercom) => i.startSession({ deviceId: ID })

  it.each([
    ['audio, then audio', talk, talk],
    ['audio, then WebRTC', talk, webrtc],
    ['WebRTC, then audio', webrtc, talk],
    ['WebRTC, then WebRTC', webrtc, webrtc],
  ])('the second is refused and the first goes on: %s', async (_name, first, second) => {
    const intercom = intercomOf()
    await first(intercom)
    await expect(second(intercom)).rejects.toThrow('already talking')
    expect(camera).toMatchObject({ open: 1, ends: 0 })
  })

  it('a talk cannot be fed or ended with the session of another', async () => {
    const intercom = intercomOf()
    const { sessionId } = await talk(intercom)
    expect(await intercom.pushTalkAudio(frame('other', 1))).toEqual({ accepted: false })
    await intercom.endTalkSession({ deviceId: ID, sessionId: 'other' })
    expect(await intercom.pushTalkAudio(frame(sessionId, 2))).toEqual({ accepted: true })
    expect(camera).toMatchObject({ fed: 1, ends: 0 })
  })

  it('writes the id of a talk in no log line', async () => {
    const intercom = intercomOf()
    const { sessionId } = await talk(intercom)
    await intercom.pushTalkAudio(frame(sessionId, 1))
    await intercom.endTalkSession({ deviceId: ID, sessionId })
    const lines = Object.values(quiet).flatMap((line) => line.mock.calls)
    expect(JSON.stringify(lines)).not.toContain(sessionId)
  })

  it('is free again after an end, a stop, and a start that failed', async () => {
    const intercom = intercomOf()
    const { sessionId } = await talk(intercom)
    await intercom.endTalkSession({ deviceId: ID, sessionId })
    const opened = await webrtc(intercom)
    await intercom.stopSession({ deviceId: ID, sessionId: opened.sessionId })
    camera.fails = true
    await expect(talk(intercom)).rejects.toThrow('camera refused')
    camera.fails = false
    await expect(talk(intercom)).resolves.toBeDefined()
    expect(camera).toMatchObject({ open: 3, ends: 2 })
  })

  it('a talker nobody hears any more is ended before the next one begins', async () => {
    const intercom = intercomOf()
    const gone = await talk(intercom)
    await intercom.pushTalkAudio(frame(gone.sessionId, 1))
    vi.advanceTimersByTime(6_000)
    const next = await talk(intercom)
    expect(camera).toMatchObject({ open: 2, ends: 1 })
    await intercom.endTalkSession({ deviceId: ID, sessionId: gone.sessionId })
    expect(await intercom.pushTalkAudio(frame(next.sessionId, 1))).toEqual({ accepted: true })
  })

  it('says that nobody talks when the start that replaced a silent talker failed', async () => {
    const intercom = intercomOf()
    await talk(intercom)
    expect(camera.talking).toBe(true)
    vi.advanceTimersByTime(20_000)
    Object.assign(camera, { hangs: true, fails: true })
    const next = expect(talk(intercom)).rejects.toThrow('camera refused')
    await vi.advanceTimersByTimeAsync(5_000)
    await next
    expect(camera.talking).toBe(false)
  })
})
