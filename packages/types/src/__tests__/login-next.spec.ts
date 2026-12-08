import { describe, expect, it } from 'vitest'
import { parseSameOriginNext } from '../auth/login-next.js'

/** The one table the hub (browser handoff) and admin-ui (`parseLoginNext`) are both pinned to. */
const ACCEPTED: readonly string[] = [
  '/',
  '/system/my-access',
  '/addon/esphome-builder/',
  '/addon/esphome-builder/page?a=1&b=2#frag',
  '/api/oauth2/authorize?response_type=code&redirect_uri=https%3A%2F%2Fapp.example%2Fcb',
]

const REFUSED: readonly string[] = [
  'https://evil.example/x',
  '//evil.example/x',
  '/\\evil.example',
  '/a/..\\/b',
  'javascript:alert(1)',
  '%2F%2Fevil.example',
  '/%5Cevil.example',
  '/%5cevil.example',
  '/../etc/passwd',
  '/a/%2e%2e/b',
  '/a/%2E%2E/b',
  '/x\n//evil',
  '/x\r',
  'dominevo://auth-callback',
  'dashboard',
  '',
  '/login',
  '/login?next=/x',
  '/login/sso',
  `/${'a'.repeat(2048)}`,
]

describe('parseSameOriginNext', () => {
  it.each(ACCEPTED)('accepts %s', (raw) => {
    expect(parseSameOriginNext(raw)).toBe(raw)
  })
  it.each(REFUSED)('refuses %j', (raw) => {
    expect(parseSameOriginNext(raw)).toBeNull()
  })
  it('refuses null and undefined', () => {
    expect(parseSameOriginNext(null)).toBeNull()
    expect(parseSameOriginNext(undefined)).toBeNull()
  })
})
