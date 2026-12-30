import { isSpeakerBusy, readErrorI18n, SpeakerBusyError } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { PeerAnsweredError } from '../../transport/peer-answered-error.js'
import {
  PEER_ANSWERED_WIRE_TYPE,
  peerAnswerFromWire,
  peerAnswerToWire,
} from '../../transport/peer-answered-wire.js'

describe('peer answer on the Moleculer wire', () => {
  it('round-trips a provider refusal with its message and i18n payload', () => {
    const answer = new PeerAnsweredError('cannot start', {
      code: 'terminal.cannot-start',
    })
    const wire = peerAnswerToWire(answer)
    expect(wire.type).toBe(PEER_ANSWERED_WIRE_TYPE)
    // Moleculer regenerates a remote error as a plain Error with type/data copied.
    const regenerated = Object.assign(new Error(wire.message), {
      type: wire.type,
      data: wire.data,
    })
    const back = peerAnswerFromWire(regenerated)
    expect(back).toBeInstanceOf(PeerAnsweredError)
    expect(back?.message).toBe('cannot start')
    expect(back?.i18nCode).toBe('terminal.cannot-start')
  })

  it('a speaker that is taken on another node is still told by its code', () => {
    const busy = new SpeakerBusyError()
    const wire = peerAnswerToWire(new PeerAnsweredError('x', readErrorI18n(busy) ?? undefined))
    const { type, data } = wire
    const back = peerAnswerFromWire(Object.assign(new Error(wire.message), { type, data }))
    expect(isSpeakerBusy(back)).toBe(true)
  })

  it('does not mistake a transport failure for an answer', () => {
    expect(peerAnswerFromWire(new Error('Request is timed out'))).toBeNull()
    expect(
      peerAnswerFromWire(Object.assign(new Error('x'), { type: 'REQUEST_TIMEOUT' })),
    ).toBeNull()
  })
})
