import { describe, expect, it } from 'vitest'
import { readSessionCookieFromHeader, SESSION_COOKIE } from '../session-cookie.js'

describe('readSessionCookieFromHeader', () => {
  it('reads the dominevo session cookie', () => {
    expect(SESSION_COOKIE).toBe('dominevo_session')
    expect(readSessionCookieFromHeader('a=1; dominevo_session=tok; b=2')).toBe('tok')
  })
})
