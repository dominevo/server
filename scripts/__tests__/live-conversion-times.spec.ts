/** The timing of a converted live picture, against a hub that says what the spec wants (D1293). */
import { encodeMediaMessage, type HubMessage } from '@dominevo/types/media-protocol'
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { Holding, letGoOnSignal } from '../hub/holding.js'
import { detectionBetween, spread } from '../hub/live-conversion-figures.js'
import { acquireAsToday } from '../hub/live-conversion-times.js'
import { type OpeningSocket, openWithoutH265, timeOpening } from '../hub/live-opening.js'

const H265 = 'hvc1.1.6.L150.90'
const ASKED = { camera: 7, profile: 'high', maxMs: 1_000 } as const
const NOTHING = { yes: [], no: [] }

/** Answers each `open` with this script: messages, and numbers for the time a picture comes at. */
class FakeHub {
  clock = 0
  closed = 0
  readonly opens: unknown[] = []

  constructor(private readonly script: (accept: string) => readonly (HubMessage | number)[]) {}

  now = (): number => this.clock

  dial = async (): Promise<OpeningSocket> => {
    let take: (data: Uint8Array | string) => void = () => {}
    const say = (message: HubMessage): void => take(JSON.stringify(message))
    return {
      send: (text) => {
        const message: unknown = JSON.parse(text)
        const kind = Reflect.get(Object(message), 't')
        if (kind === 'hello') queueMicrotask(() => say({ t: 'welcome', limits: { streams: 4 } }))
        if (kind !== 'open') return
        this.opens.push(message)
        const began = this.clock
        this.script(text).forEach((step, i) => {
          if (typeof step !== 'number') return say(step)
          this.clock = began + step
          const header = { kind: 'video-unit', seq: i + 1, timeMs: 0, epoch: 0, run: 1, stream: 1 }
          take(encodeMediaMessage({ ...header, kind: 'video-unit' }, new Uint8Array([1])))
        })
      },
      close: () => (this.closed += 1),
      onMessage: (told) => (take = told),
      onEnd: () => {},
    }
  }
}

const serves = (
  codecPath: 'as-is' | 'lower-stream' | 'converted',
  reduced: 'conversion-starting' | 'detection-busy' | 'conversion-failed' | null = null,
) => ({ served: 'high', codecPath, reduced }) as const
const opened = (served: ReturnType<typeof serves>): HubMessage => ({
  ...{ t: 'opened', stream: 1, profiles: ['high'], audio: false, talk: false, recorded: false },
  ...served,
})

describe('an opening', () => {
  it('times the first picture and the conversion apart', async () => {
    const hub = new FakeHub(() => [
      opened(serves('lower-stream', 'conversion-starting')),
      300,
      340,
      { t: 'profile', stream: 1, ...serves('converted') },
      2_100,
    ])
    const opening = await timeOpening(await hub.dial(), { ...ASKED, accept: NOTHING }, hub.now)
    expect(opening).toMatchObject({
      kind: 'open',
      times: { firstMs: 300, first: 'lower-stream (conversion-starting)', fullMs: 2_100 },
    })
  })

  it('a conversion that never comes has no time', async () => {
    const hub = new FakeHub(() => [
      opened(serves('lower-stream', 'conversion-starting')),
      300,
      { t: 'profile', stream: 1, ...serves('lower-stream') },
      340,
    ])
    const opening = await timeOpening(await hub.dial(), { ...ASKED, accept: NOTHING }, hub.now)
    expect(opening).toMatchObject({ kind: 'open', times: { firstMs: 300, fullMs: null } })
  })

  it('one that stays small has no time either', async () => {
    const hub = new FakeHub(() => [
      opened(serves('converted', 'detection-busy')),
      300,
      { t: 'profile', stream: 1, ...serves('converted', 'conversion-failed') },
      340,
    ])
    const opening = await timeOpening(await hub.dial(), { ...ASKED, accept: NOTHING }, hub.now)
    expect(opening).toMatchObject({ kind: 'open', times: { firstMs: 300, fullMs: null } })
  })

  it('says no to H.265 when the hub asks, and opens again', async () => {
    const unasked: HubMessage = {
      ...{ t: 'refused', stream: 1, command: 'open', reason: 'codec-unasked' },
      ...{ fallback: false, codec: H265 },
    }
    const hub = new FakeHub((said) =>
      said.includes(H265) ? [opened(serves('converted')), 900] : [unasked],
    )
    const { opening, accept } = await openWithoutH265(hub.dial, ASKED)
    expect(accept).toEqual({ yes: [], no: [H265] })
    expect(opening.kind).toBe('open')
    expect(hub.opens).toHaveLength(2)
    expect(hub.closed).toBe(1)
  })
})

describe('a conversion asked for as the WebRTC view does', () => {
  const REQUEST = {
    deviceId: 7,
    source: { kind: 'cam-stream', camStreamId: 'main' },
    encode: { video: { codec: 'h264' }, audio: 'passthrough' },
  } as const
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

  /** A hub whose answer to the acquire the spec gives. */
  function hub() {
    let answers = (_answer: unknown): void => {}
    const released: unknown[] = []
    const call = async (_verb: 'GET' | 'POST', path: string, input?: unknown): Promise<unknown> => {
      if (path !== 'streamBroker.releaseEgressTranscode') {
        return new Promise((resolve) => (answers = resolve))
      }
      released.push(input)
      return {}
    }
    return { call, released, answers: (answer: unknown) => answers(answer) }
  }

  it.each([
    ['is measured', { pipelineKey: 'k', transcoded: true }, true],
    ['answers what nobody can read', { pipelineKey: 'k' }, false],
  ] as const)('is let go when it %s', async (_how, answer, reads) => {
    const { call, released, answers } = hub()
    const asked = acquireAsToday({ call }, REQUEST, new Holding())
    answers(answer)
    if (reads) expect(await asked).toMatchObject({ transcoded: true })
    else await expect(asked).rejects.toThrow()
    expect(released).toEqual([{ pipelineKey: 'k' }])
  })

  it('is let go when the script is stopped while it starts, before the script ends', async () => {
    const { call, released, answers } = hub()
    const holding = new Holding()
    const signals = new EventEmitter()
    const exit = vi.fn()
    letGoOnSignal(holding, { signals, exit, failed: () => {} })
    const asked = acquireAsToday({ call }, REQUEST, holding)
    signals.emit('SIGINT')
    await settle()
    expect(exit).not.toHaveBeenCalled()
    answers({ pipelineKey: 'k', transcoded: true })
    await asked
    await settle()
    expect(released).toEqual([{ pipelineKey: 'k' }])
    expect(exit).toHaveBeenCalledWith(130)
    await expect(acquireAsToday({ call }, REQUEST, holding)).rejects.toThrow('ending')
  })

  it('says so when it could not be let go', async () => {
    const holding = new Holding()
    const signals = new EventEmitter()
    const failed = vi.fn()
    letGoOnSignal(holding, { signals, exit: () => {}, failed })
    const using = holding.using(
      async () => 'k',
      async () => {
        throw new Error('no hub')
      },
      () => new Promise<void>((resolve) => setImmediate(resolve)),
    )
    const ended = expect(using).rejects.toThrow('no hub')
    signals.emit('SIGTERM')
    await ended
    await settle()
    expect(failed).toHaveBeenCalledWith(expect.stringContaining('no hub'))
  })
})

describe('the figures', () => {
  it('no value is not zero', () => {
    expect(spread([])).toBeNull()
    expect(spread([900, 100, 200])).toEqual({ count: 3, medianMs: 200, worstMs: 900 })
    expect(spread([100, 200])).toMatchObject({ medianMs: 150 })
  })

  it('detection is the difference of two readings', () => {
    const at = (answered: number, answeredMs: number, shed: number) => [
      { deviceId: 1, inference: { answered, answeredMs, unanswered: 0, shed, superseded: 0 } },
    ]
    expect(detectionBetween(at(100, 9_000, 0), at(130, 10_500, 10))).toEqual({
      ...{ answered: 30, meanMs: 50 },
      lost: 0.25,
    })
    expect(detectionBetween(at(100, 9_000, 0), at(5, 100, 0))).toMatchObject({ meanMs: null })
  })
})
