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
