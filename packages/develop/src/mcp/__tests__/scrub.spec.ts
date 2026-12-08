import { describe, expect, it } from 'vitest'
import { scrubSecrets, scrubValue } from '../scrub.js'

describe('scrubSecrets', () => {
  it('redacts token-like strings and credential paths', () => {
    const raw =
      'token=tok_abcDEF1234567890 and glsa_ABCDEFGHIJ and Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb path=/Users/me/.dominevo/hub.json'
    const out = scrubSecrets(raw)
    expect(out).not.toContain('tok_')
    expect(out).not.toContain('glsa_')
    expect(out).not.toContain('eyJ')
    expect(out).toContain('[REDACTED]')
  })

  it('redacts secret-looking object keys', () => {
    const out = scrubValue({ token: 'secret-value-here', ok: true })
    expect(out).toEqual({ token: '[REDACTED]', ok: true })
  })

  it('keeps the `secret` flag and the secretFields names of a schema, but still redacts a secret VALUE', () => {
    const out = scrubValue({
      fields: [{ key: 'topic', secret: true, required: true }],
      secretFields: ['topic'],
      secret: 'hunter2-the-real-secret',
    })
    expect(out).toEqual({
      fields: [{ key: 'topic', secret: true, required: true }],
      secretFields: ['topic'],
      secret: '[REDACTED]',
    })
  })

  it('keeps the descriptors of the secrets a call still needs, but not a string under the same key', () => {
    const needs = [
      {
        status: 'secret-required',
        field: 'url',
        label: 'Endpoint URL',
        how: ['Open it'],
      },
    ]
    expect(scrubValue({ incompleteUntilSecretSet: needs, secretRequired: needs })).toEqual({
      incompleteUntilSecretSet: needs,
      secretRequired: needs,
    })
    expect(scrubValue({ incompleteUntilSecretSet: 'hunter2-the-real-secret' })).toEqual({
      incompleteUntilSecretSet: '[REDACTED]',
    })
  })
})

describe('scrubValue keeps flags that merely mention a secret', () => {
  it('leaves a boolean under a secret-named key, still redacts a string under it', () => {
    expect(scrubValue({ hasSecret: true, secretSet: false, passwordIsDefault: true })).toEqual({
      hasSecret: true,
      secretSet: false,
      passwordIsDefault: true,
    })
    expect(scrubValue({ hasSecret: 'hunter2-the-real-secret' })).toEqual({
      hasSecret: '[REDACTED]',
    })
  })
})
