import { describe, expect, it } from 'vitest'
import { shouldWarnNoTurn } from '../turn-warning-state'

const TURN = {
  urls: ['turn:turn.example.com:3478?transport=udp'],
  username: 'u',
  credential: 'c',
}
const STUN = { urls: 'stun:stun.example.com:3478' }

describe('shouldWarnNoTurn', () => {
  it('warns when the registry answered and no provider is installed', () => {
    expect(shouldWarnNoTurn('absent', { status: 'pending' })).toBe(true)
  })

  it('warns when providers answered with no servers', () => {
    expect(shouldWarnNoTurn('present', { status: 'success', data: [] })).toBe(true)
  })

  it('does not count a STUN-only entry as a TURN server', () => {
    expect(shouldWarnNoTurn('present', { status: 'success', data: [STUN] })).toBe(true)
  })

  it('stays quiet when a TURN server is configured', () => {
    expect(shouldWarnNoTurn('present', { status: 'success', data: [STUN, TURN] })).toBe(false)
    expect(
      shouldWarnNoTurn('present', {
        status: 'success',
        data: [{ urls: 'turns:t.example.com:443' }],
      }),
    ).toBe(false)
    expect(
      shouldWarnNoTurn('present', {
        status: 'success',
        data: [{ urls: 'TURN:t.example.com:3478' }],
      }),
    ).toBe(false)
  })

  it('stays quiet while the answer is not known (D315)', () => {
    expect(shouldWarnNoTurn('pending', { status: 'pending' })).toBe(false)
    expect(shouldWarnNoTurn('unknown', { status: 'success', data: [] })).toBe(false)
    expect(shouldWarnNoTurn('present', { status: 'pending' })).toBe(false)
    expect(shouldWarnNoTurn('present', { status: 'error' })).toBe(false)
  })
})
