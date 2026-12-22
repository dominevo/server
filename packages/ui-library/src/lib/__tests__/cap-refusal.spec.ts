import { describe, expect, it } from 'vitest'
import { capRefusalMessage } from '../cap-refusal'

describe('capRefusalMessage', () => {
  it('reads the power-source refusal message', () => {
    expect(
      capRefusalMessage({ accepted: false, reason: 'switch-offline', message: 'Plug is offline' }),
    ).toBe('Plug is offline')
  })

  it('reads a status refusal detail', () => {
    expect(capRefusalMessage({ status: 'refused', reason: 'no-axis', detail: 'No axis' })).toBe(
      'No axis',
    )
  })

  it('falls back to the reason code when the refusal has no text', () => {
    expect(capRefusalMessage({ status: 'refused', reason: 'unknown-tile' })).toBe('unknown-tile')
    expect(capRefusalMessage({ accepted: false })).toBe('refused')
  })

  it('is null for an accepted, applied, void or unrelated answer', () => {
    expect(capRefusalMessage({ accepted: true })).toBeNull()
    expect(capRefusalMessage({ status: 'applied' })).toBeNull()
    expect(capRefusalMessage(undefined)).toBeNull()
    expect(capRefusalMessage(null)).toBeNull()
    expect(capRefusalMessage('refused')).toBeNull()
    expect(capRefusalMessage({ ok: true })).toBeNull()
  })
})
