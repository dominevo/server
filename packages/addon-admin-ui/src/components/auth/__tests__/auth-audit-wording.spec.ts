/** The `credential-used` audit action is worded, not shown as a raw name. */
import { describe, expect, it } from 'vitest'

import { describeAuditEvent } from '../auth-audit-wording'

describe('describeAuditEvent: credential-used', () => {
  it('names the credential when known and shows the client and request count', () => {
    const wording = describeAuditEvent(
      {
        id: 'a',
        at: 1,
        action: 'credential-used',
        credentialId: 'tok-1',
        detail: { client: 'curl/8', requests: 3 },
      },
      new Map([['tok-1', 'ops']]),
    )
    expect(wording.title).toBe('ops used')
    expect(wording.details).toEqual(['client: curl/8', '3 requests'])
  })

  it('never falls back to the raw action name for an unknown credential', () => {
    const wording = describeAuditEvent(
      { id: 'a', at: 1, action: 'credential-used', credentialId: 'gone' },
      new Map(),
    )
    expect(wording.title).toBe('Credential used')
    expect(wording.title).not.toBe('credential-used')
  })
})

describe('describeAuditEvent: what leads to a session (planning#1625)', () => {
  const wordingOf = (action: string, detail: Readonly<Record<string, string>>) =>
    describeAuditEvent({ id: 'a', at: 1, action, credentialId: 'sess-parent', detail }, new Map())

  it('a hand-off code created says what it is for and how the person signed in', () => {
    expect(
      wordingOf('handoff-code-minted', {
        purpose: 'new-session',
        method: 'passkey',
        client: 'viewer/1.0',
      }),
    ).toEqual({
      title: 'One-time sign-in code created',
      details: ['Opens a new session', 'Signed in with Passkey', 'client: viewer/1.0'],
    })
  })

  it('a hand-off code used names the session it opened', () => {
    expect(
      wordingOf('handoff-code-redeemed', { purpose: 'new-session', openedSessionId: 'sess-child' }),
    ).toEqual({
      title: 'One-time sign-in code used',
      details: ['Opens a new session', 'Opened session sess-child'],
    })
  })

  it('every purpose the hub writes is worded, and an unknown one is still shown', () => {
    const purposeLine = (purpose: string) => wordingOf('handoff-code-redeemed', { purpose }).details
    expect(purposeLine('renew')).toEqual(['Continues the same session'])
    expect(purposeLine('step-up')).toEqual(['Confirms a sensitive action'])
    expect(purposeLine('later-purpose')).toEqual(['later-purpose'])
  })

  it('a passkey added by an administrator names who added it', () => {
    expect(wordingOf('passkey-enrolled', { client: 'curl/8' })).toEqual({
      title: 'Passkey added',
      details: ['client: curl/8'],
    })
    expect(wordingOf('passkey-enrolled', { by: 'u-root' }).details).toEqual([
      'Added by administrator u-root',
    ])
  })
})
