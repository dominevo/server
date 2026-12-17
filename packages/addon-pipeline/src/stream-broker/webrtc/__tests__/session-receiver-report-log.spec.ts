import { describe, it, expect } from 'vitest'
import { makeSession } from './session-pli-fixture'

describe('receiver report log (planning#1322)', () => {
  it('carries the numeric deviceId tag and the loss fields', () => {
    const { session, logs } = makeSession()
    Reflect.apply(Reflect.get(session, 'logReceiverReport'), session, [
      {
        fractionLost: 128,
        packetsLost: 42,
        highestSequence: 9001,
        jitter: 900,
      },
    ])
    const line = logs.find((l) => l.message === 'webrtc receiver report')
    expect(line?.tags).toEqual({ deviceId: 615 })
    expect(line?.meta).toMatchObject({
      sessionId: 'sess-1',
      lossPct: 50,
      cumulativeLost: 42,
      highestSequence: 9001,
      jitterMs: 10,
      resendsTotal: 0,
      sinceLastResendMs: -1,
    })
  })

  it('is info when loss is reported, debug when clean and no re-send is recent', () => {
    const { session, logs } = makeSession()
    const rr = (fractionLost: number) =>
      Reflect.apply(Reflect.get(session, 'logReceiverReport'), session, [
        { fractionLost, packetsLost: 0, highestSequence: 1, jitter: 0 },
      ])
    rr(0)
    rr(26)
    Reflect.set(session, 'lastKeyframeResendAt', Date.now() - 2_000)
    rr(0)
    Reflect.set(session, 'lastKeyframeResendAt', Date.now() - 60_000)
    rr(0)
    expect(logs.map((l) => l.level)).toEqual(['debug', 'info', 'info', 'debug'])
  })
})
