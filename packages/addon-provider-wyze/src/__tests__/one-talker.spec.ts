/**
 * One talker per camera, whichever way the voice comes in (planning#1368, D1326).
 *
 * Disarm (each was run): no `speaker.take` in `startTalk` -> "is refused"; no session id check in
 * `pushTalkAudio` / `endTalk` -> "cannot be fed or ended"; no `turn.release` -> "is free".
 */
import { type InferNativeProvider, type intercomCapability, SpeakerHold } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WyzeCamera } from '../wyze-camera.js'

type Intercom = InferNativeProvider<typeof intercomCapability>

const ID = 31
const quiet = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const logger = { ...quiet, withTags: () => logger, child: () => logger }
const camera = { fed: 0, open: 0, ends: 0, fails: false }

/** The camera without its network: only what the intercom touches. */
function intercomOf(): Intercom {
  let provider: Intercom | null = null
  const connection = {
    hasTwoWayStreaming: true,
    startIntercom: async () => {
      if (camera.fails) throw new Error('camera refused')
      camera.open += 1
    },
    stopIntercom: () => {
      camera.ends += 1
    },
    getBackchannelCodec: () => ({ codec: 0x8f, sampleRate: 8000, channels: 1 }),
    writeAudio: () => {
      camera.fed += 1
    },
  }
  const subject = Object.assign(Object.create(WyzeCamera.prototype), {
    talk: null,
    speaker: new SpeakerHold(),
    streamManager: { current: { connection } },
    ctx: {
      logger,
      registerNativeCap: (_cap: unknown, given: Intercom) => {
        provider = given
      },
    },
  })
  Object.defineProperty(subject, 'id', { value: ID })
  Reflect.get(WyzeCamera.prototype, 'registerIntercomProvider').call(subject)
  if (provider === null) throw new Error('no intercom registered')
  return provider
}
const talk = (intercom: Intercom) => intercom.startTalkSession({ deviceId: ID })
const frame = (sessionId: string, sequenceNumber: number) =>
  ({
    ...{ deviceId: ID, sessionId, sequenceNumber },
    ...{ audioBase64: 'AAAA', codec: 's16le' as const, sampleRate: 8000, channels: 1 },
  }) as const

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(camera, { fed: 0, open: 0, ends: 0, fails: false })
})
afterEach(() => vi.useRealTimers())

describe('a camera with one speaker', () => {
  it('the second is refused and the first goes on', async () => {
    const intercom = intercomOf()
    const { sessionId } = await talk(intercom)
    await expect(talk(intercom)).rejects.toThrow('already talking')
    expect(camera).toMatchObject({ open: 1, ends: 0 })
    expect(await intercom.pushTalkAudio(frame(sessionId, 1))).toEqual({ accepted: true })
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

  it('is free again after an end and after a start that failed', async () => {
    const intercom = intercomOf()
    const { sessionId } = await talk(intercom)
    await intercom.endTalkSession({ deviceId: ID, sessionId })
    camera.fails = true
    await expect(talk(intercom)).rejects.toThrow('camera refused')
    camera.fails = false
    await expect(talk(intercom)).resolves.toBeDefined()
    expect(camera).toMatchObject({ open: 2, ends: 1 })
  })

  it('a talker nobody hears any more is ended before the next one begins', async () => {
    const intercom = intercomOf()
    const gone = await talk(intercom)
    await intercom.pushTalkAudio(frame(gone.sessionId, 1))
    vi.advanceTimersByTime(6_000)
    const next = await talk(intercom)
    expect(camera).toMatchObject({ open: 2, ends: 1 })
    expect(await intercom.pushTalkAudio(frame(gone.sessionId, 2))).toEqual({ accepted: false })
    expect(await intercom.pushTalkAudio(frame(next.sessionId, 1))).toEqual({ accepted: true })
  })
})
