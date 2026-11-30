import { describe, expect, it } from 'vitest'
import { parseAppWebCallback } from '../app-callback.js'
import { parseAppFlowRequest } from '../app-flow.js'

const ORIGINS = ['https://viewer.dominevo.app', 'http://localhost:8099']
const CHALLENGE = 'A'.repeat(43)
const base = {
  code_challenge: CHALLENGE,
  code_challenge_method: 'S256',
  state: 'st-1',
  purpose: 'new-session',
}

describe('web viewer callback allow-list (D1114)', () => {
  it('accepts exactly <listed origin>/auth/callback', () => {
    expect(parseAppWebCallback('https://viewer.dominevo.app/auth/callback', ORIGINS)).toBe(
      'https://viewer.dominevo.app/auth/callback',
    )
    expect(parseAppWebCallback('http://localhost:8099/auth/callback', ORIGINS)).toBe(
      'http://localhost:8099/auth/callback',
    )
  })

  it.each([
    'https://evil.example/auth/callback',
    'https://viewer.dominevo.app.evil.example/auth/callback',
    'https://*.dominevo.app/auth/callback',
    'https://viewer.dominevo.app/other',
    'https://viewer.dominevo.app/auth/callback/',
    'https://viewer.dominevo.app/auth/callback?x=1',
    'https://viewer.dominevo.app/auth/callback#frag',
    'https://user:pw@viewer.dominevo.app/auth/callback',
    'http://viewer.dominevo.app/auth/callback',
    'http://localhost:9999/auth/callback',
    'javascript:alert(1)',
    'not a url',
  ])('refuses %s', (raw) => {
    expect(parseAppWebCallback(raw, ORIGINS)).toBeNull()
  })

  it('refuses everything when no origin is listed', () => {
    expect(parseAppWebCallback('https://viewer.dominevo.app/auth/callback', [])).toBeNull()
  })

  it('parseAppFlowRequest takes a web redirect only with the origin list', () => {
    const redirect = 'https://viewer.dominevo.app/auth/callback'
    expect(parseAppFlowRequest({ ...base, redirect })).toEqual({
      ok: false,
      reason: 'bad-redirect',
    })
    const parsed = parseAppFlowRequest({ ...base, redirect }, { webOrigins: ORIGINS })
    expect(parsed.ok && parsed.request.redirect).toBe(redirect)
    expect(
      parseAppFlowRequest(
        { ...base, redirect: 'https://evil.example/auth/callback' },
        { webOrigins: ORIGINS },
      ),
    ).toEqual({ ok: false, reason: 'bad-redirect' })
  })

  it('keeps the native scheme working with and without origins', () => {
    const parsed = parseAppFlowRequest(
      { ...base, redirect: 'dominevo://auth-callback' },
      { webOrigins: ORIGINS },
    )
    expect(parsed.ok && parsed.request.redirect).toBe('dominevo://auth-callback')
  })
})
