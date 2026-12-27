/** The timing of a converted live picture, against a hub that says what the spec wants (D1293). */
import { encodeMediaMessage, type HubMessage } from '@dominevo/types/media-protocol'
import { describe, expect, it } from 'vitest'
import { detectionBetween, spread } from '../hub/live-conversion-figures.js'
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
  reduced: 'conversion-starting' | null = null,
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
