import { describe, expect, it } from 'vitest'
import { readSessionCookieFromHeader, SESSION_COOKIE } from '../session-cookie.js'

describe('readSessionCookieFromHeader', () => {
  it('reads the dominevo session cookie', () => {
    expect(SESSION_COOKIE).toBe('dominevo_session')
    expect(readSessionCookieFromHeader('a=1; dominevo_session=tok; b=2')).toBe('tok')
  })

  it('does not accept the retired camstack_session cookie as a session', () => {
    expect(readSessionCookieFromHeader('camstack_session=tok')).toBeNull()
    expect(readSessionCookieFromHeader('a=1; camstack_session=tok')).toBeNull()
  })
})
