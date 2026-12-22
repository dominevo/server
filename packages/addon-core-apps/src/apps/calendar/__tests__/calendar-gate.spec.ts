import { describe, expect, it } from 'vitest'
import { gateView } from '../calendar-gate.js'

describe('gateView', () => {
  it('shows the app only when the session may view it', () => {
    expect(gateView('granted')).toBe('content')
  })
  it('claims nothing while the hub has not said who this session is: pending never looks denied', () => {
    expect(gateView('pending')).toBe('blank')
  })
  it('says "not for your account" only for a real denial', () => {
    expect(gateView('denied')).toBe('denied')
  })
  it('a read that could not be made is an error, never a refusal and never empty', () => {
    expect(gateView('unavailable')).toBe('error')
  })
})
