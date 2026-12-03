import { describe, expect, it } from 'vitest'
import { passkeyRunsOn } from '../signin-approval-origin.js'

describe('passkeyRunsOn', () => {
  it('matches the rpId and a subdomain of it, on a dot boundary only', () => {
    expect(passkeyRunsOn('example.test', ['example.test'])).toBe(true)
    expect(passkeyRunsOn('hub.example.test', ['example.test'])).toBe(true)
    expect(passkeyRunsOn('evilexample.test', ['example.test'])).toBe(false)
    expect(passkeyRunsOn('example.test.evil.test', ['example.test'])).toBe(false)
  })

  it('compares case-insensitively', () => {
    expect(passkeyRunsOn('hub.example.test', ['Example.TEST'])).toBe(true)
  })

  it('never matches an IP literal or an empty rpId', () => {
    expect(passkeyRunsOn('192.168.1.9', ['192.168.1.9'])).toBe(false)
    expect(passkeyRunsOn('[fd00::1]', ['example.test'])).toBe(false)
    expect(passkeyRunsOn('example.test', [''])).toBe(false)
  })
})
