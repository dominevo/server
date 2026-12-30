/**
 * The microphone of a HomeKit stream on its way to the camera's speaker (planning#1368).
 *
 * Disarm (each was run): `retry.ended()` replaced by `retry.notOpened()` -> "ever more
 * rarely"; `retry.busy()` not asked -> "says once"; the answer of `pushTalkAudio` not looked at -> "takes nothing any more";
 * `retry.accepted()` left out -> "in between"; `isOn` always true -> "belongs to the one before"; no
 * `opening` test after the start -> "while the camera is still opening".
 */
import {
  type IScopedLogger,
  SpeakerBusyError,
  TALK_REFUSED_IN_A_ROW_MAX,
  TALK_RETRY_FIRST_MS,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type UpstreamIntercom, UpstreamTalk, type UpstreamTalkFrame } from '../upstream-talk.js'

const logger: IScopedLogger = {
  ...{ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  child: () => logger,
  withTags: () => logger,
}

function camera() {
  const calls: string[] = []
  const frames: UpstreamTalkFrame[] = []
  const state = { starts: 0, takes: (_frame: UpstreamTalkFrame): boolean => true }
  const intercom: UpstreamIntercom = {
    startTalkSession: vi.fn(async () => {
      state.starts += 1
      calls.push(`start ${String(state.starts)}`)
      return { sessionId: `talk-${String(state.starts)}` }
    }),
    pushTalkAudio: vi.fn(async (frame: UpstreamTalkFrame) => {
      frames.push(frame)
      return { accepted: state.takes(frame) }
    }),
    endTalkSession: vi.fn(async ({ sessionId }: { readonly sessionId: string }) => {
      calls.push(`end ${sessionId}`)
    }),
  }
  const dropped = vi.fn()
  const talk = new UpstreamTalk({ intercom: () => intercom, logger, dropped })
  const say = async (count = 1): Promise<void> => {
    for (let i = 0; i < count; i += 1) await talk.push(Buffer.alloc(40, 1), 16_000)
  }
  return { talk, say, intercom, calls, frames, state, dropped }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('the voice of a HomeKit stream', () => {
  it('opens one session for a burst, and each frame goes on as it came', async () => {
    const { talk, calls, frames } = camera()
    await Promise.all([1, 2, 3].map((n) => talk.push(Buffer.alloc(40, n), 16_000)))
    await talk.push(Buffer.alloc(40, 4), 16_000)
    expect(calls).toEqual(['start 1'])
    expect(frames.at(-1)).toEqual({
      ...{ sessionId: 'talk-1', sequenceNumber: frames.length, sampleRate: 16_000 },
      ...{ audioBase64: Buffer.alloc(40, 4).toString('base64'), codec: 'opus', channels: 1 },
    })
  })

  it('starts over when the camera takes nothing any more', async () => {
    const { say, calls, state, dropped } = camera()
    state.takes = ({ sessionId }) => sessionId !== 'talk-1'
    await say(TALK_REFUSED_IN_A_ROW_MAX - 1)
    expect(calls).toEqual(['start 1'])
    await say(2)
    expect(calls).toEqual(['start 1', 'end talk-1'])
    vi.advanceTimersByTime(TALK_RETRY_FIRST_MS)
    await say(TALK_REFUSED_IN_A_ROW_MAX + 1)
    expect(calls).toEqual(['start 1', 'end talk-1', 'start 2'])
    expect(dropped.mock.calls.filter(([why]) => why === 'upstream-push-failed')).toHaveLength(
      TALK_REFUSED_IN_A_ROW_MAX,
    )
  })

  it('goes on when the camera takes a frame in between', async () => {
    const { say, calls, state } = camera()
    state.takes = ({ sequenceNumber }) => sequenceNumber % TALK_REFUSED_IN_A_ROW_MAX === 0
    await say(3 * TALK_REFUSED_IN_A_ROW_MAX)
    expect(calls).toEqual(['start 1'])
  })

  it('an answer that belongs to the one before does not end the session that is on', async () => {
    const { talk, say, intercom, calls } = camera()
    await say()
    const late: ((result: { accepted: boolean }) => void)[] = []
    vi.mocked(intercom.pushTalkAudio).mockImplementation(
      () => new Promise((resolve) => late.push(resolve)),
    )
    const sent = Array.from({ length: 2 * TALK_REFUSED_IN_A_ROW_MAX }, () =>
      talk.push(Buffer.alloc(40), 16_000),
    )
    for (const answer of late.splice(0, TALK_REFUSED_IN_A_ROW_MAX)) answer({ accepted: false })
    await vi.advanceTimersByTimeAsync(TALK_RETRY_FIRST_MS)
    vi.mocked(intercom.pushTalkAudio).mockResolvedValue({ accepted: true })
    await say()
    expect(calls).toEqual(['start 1', 'end talk-1', 'start 2'])
    for (const answer of late) answer({ accepted: false })
    await Promise.all(sent)
    await say()
    expect(calls).toEqual(['start 1', 'end talk-1', 'start 2'])
  })

  it('starts over when a push breaks, and asks a camera that refuses once a second', async () => {
    const { say, intercom, calls } = camera()
    vi.mocked(intercom.pushTalkAudio).mockRejectedValueOnce(new Error('socket hang up'))
    await say()
    expect(calls).toEqual(['start 1', 'end talk-1'])
    vi.mocked(intercom.startTalkSession).mockRejectedValue(new Error('speaker-busy'))
    vi.advanceTimersByTime(TALK_RETRY_FIRST_MS)
    await say(5)
    expect(intercom.startTalkSession).toHaveBeenCalledTimes(2)
  })

  it('a camera that never takes the sound is asked ever more rarely, and it is said once', async () => {
    const { talk, state, calls } = camera()
    state.takes = () => false
    for (let ms = 0; ms < 60_000; ms += 20) {
      await talk.push(Buffer.alloc(40), 16_000)
      vi.advanceTimersByTime(20)
    }
    expect(state.starts).toBe(6)
    expect(calls.filter((call) => call.startsWith('end'))).toHaveLength(6)
    const said = vi.mocked(logger.info).mock.calls.map(([text]) => text)
    expect(said.filter((text) => text.includes('does not take the sound'))).toHaveLength(1)
    expect(said.filter((text) => text.includes('opened'))).toHaveLength(1)
  })

  it('says once that somebody else talks', async () => {
    const { say, intercom } = camera()
    vi.mocked(intercom.startTalkSession).mockRejectedValue(new SpeakerBusyError())
    for (let i = 0; i < 4; i += 1) {
      await say()
      vi.advanceTimersByTime(TALK_RETRY_FIRST_MS)
    }
    expect(intercom.startTalkSession).toHaveBeenCalledTimes(4)
    expect(logger.info).toHaveBeenCalledTimes(1)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('does not ask a camera without a speaker again', async () => {
    const intercom = vi.fn(() => undefined)
    const dropped = vi.fn()
    const talk = new UpstreamTalk({ intercom, logger, dropped })
    for (let i = 0; i < 3; i += 1) expect(await talk.push(Buffer.alloc(40), 16_000)).toBe(false)
    expect(dropped.mock.calls).toEqual(Array(3).fill(['upstream-no-talk-session']))
  })
})

describe('the end of the stream', () => {
  it('ends the session once, and a frame that still arrives opens none', async () => {
    const { talk, say, calls } = camera()
    await say()
    await talk.close()
    await talk.close()
    await say()
    expect(calls).toEqual(['start 1', 'end talk-1'])
  })

  it('ends a session that opened while the camera is still opening it', async () => {
    const { talk, say, calls } = camera()
    const saying = say()
    await talk.close()
    await saying
    expect(calls).toEqual(['start 1', 'end talk-1'])
  })
})
