import { describe, expect, it } from 'vitest'
import {
  findSecretField,
  isSecretKey,
  redactSecretLike,
  redactSecretText,
  REDACTED_VALUE,
  VALUE_PATTERNS,
} from '../secret-heuristics.js'

/** One sample per value pattern, built from fragments so no scanner mistakes it for a real credential. */
const SAMPLES: { readonly [name: string]: string } = {
  'url-with-credentials': ['rtsp://admin', ':hunter2', '@10.0.0.5/stream'].join(''),
  jwt: ['eyJhbGciOiJI', 'UzI1NiJ9', 'abcdefghij'].join('.'),
  bearer: 'Bearer abc123def456',
  basic: 'Basic dXNlcjpwYXNzd29yZA==',
  pem: ['-----BEGIN ', 'PRIVATE KEY-----'].join(''),
  'anthropic-key': ['sk', 'ant', 'api03-abcdefghij1234'].join('-'),
  'sk-key': ['sk', 'abcdefghijklmnopqrstuv'].join('-'),
  'github-token': ['ghp', '_', 'abcdefghijklmnopqrstuvwxyz0123'].join(''),
  'aws-access-key': ['AK', 'IA', 'ABCDEFGHIJKLMNOP'].join(''),
  'slack-token': ['xox', 'b-', '12345678-abcdefgh'].join(''),
  'slack-webhook': ['https://hooks.slack', '.com/services/T000/B000/XXXX'].join(''),
  'url-secret-param': 'https://cdn.example.org/clip.mp4?sig=abcdef123456&x=1',
}

describe('value patterns', () => {
  it('has a sample for every pattern, so none goes untested', () => {
    expect(Object.keys(SAMPLES).toSorted()).toEqual(VALUE_PATTERNS.map((p) => p.name).toSorted())
  })

  it.each(
    Object.entries(SAMPLES),
  )('%s: an input carrying it is refused, under an innocent key', (_name, sample) => {
    expect(findSecretField({ note: sample }, 'tags.setStyle')).toBe('note (value)')
    expect(findSecretField({ list: ['ok', sample] }, 'tags.setStyle')).toBe('list[1] (value)')
  })

  it.each(Object.entries(SAMPLES))('%s: an output carrying it is redacted', (_name, sample) => {
    expect(redactSecretLike({ note: sample, keep: 'fine' })).toEqual({
      note: REDACTED_VALUE,
      keep: 'fine',
    })
  })

  it.each(
    Object.entries(SAMPLES),
  )('%s: free text keeps its sentence and loses the credential', (_name, sample) => {
    const out = redactSecretText(`call failed for ${sample} after 3 tries`)
    expect(out).toContain('call failed for')
    expect(out).toContain('after 3 tries')
    expect(out).toContain(REDACTED_VALUE)
    expect(out).not.toContain(sample)
  })

  it('leaves ordinary strings alone', () => {
    for (const value of [
      'https://example.org/page?id=3',
      'Front door',
      'a basic setup',
      'skip-this-item',
      'rtsp://10.0.0.5/stream',
    ]) {
      expect(findSecretField({ v: value })).toBeNull()
    }
  })
})

describe('key heuristics', () => {
  it.each([
    'api-key',
    'x-api-key',
    'client-secret',
    'access_key',
    'auth-token',
    'private-key',
    'pairingCode',
    'pairing_code',
    'verification-code',
    'verificationCode',
    'signature',
    'webhookUrl',
    'webhook_url',
    'webhook-url',
    'connectionString',
    'connection_string',
    'dsn',
    'sentryDsn',
  ])('flags %s', (key) => {
    expect(isSecretKey(key)).toBe(true)
  })

  it.each([
    'device-id',
    'display-name',
    'max_items',
    'codec',
    'countryCode',
    'hashtag',
  ])('lets %s through', (key) => {
    expect(isSecretKey(key)).toBe(false)
  })

  it('judges a hash key by its value: a content digest passes, anything else is a credential', () => {
    expect(isSecretKey('hash', '', 'a'.repeat(64))).toBe(false)
    expect(isSecretKey('fileHash', '', 'A1'.repeat(16))).toBe(false)
    expect(
      isSecretKey('hash', '', '$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ0123'),
    ).toBe(true)
    expect(isSecretKey('passwordHash', '', 'a'.repeat(64))).toBe(true)
    expect(isSecretKey('hash', '', 'opaque-token-value')).toBe(true)
    expect(isSecretKey('hash')).toBe(false)
  })

  it('applies the hash judgement through the input scan and the output redaction', () => {
    expect(findSecretField({ frame: { hash: 'b'.repeat(40) } })).toBeNull()
    expect(findSecretField({ user: { hash: '$argon2id$v=19$m=65536' } })).toBe('user.hash')
    expect(redactSecretLike({ hash: 'b'.repeat(40), other: { hash: 'not-a-digest' } })).toEqual({
      hash: 'b'.repeat(40),
      other: { hash: REDACTED_VALUE },
    })
  })

  it('treats a pairing code as secret on any method, and a bare code only on an auth one', () => {
    expect(findSecretField({ pairingCode: '123456' }, 'places.upsert')).toBe('pairingCode')
    expect(findSecretField({ code: '123456' }, 'places.upsert')).toBeNull()
    expect(findSecretField({ code: '123456' }, 'userManagement.confirmTotp')).toBe('code')
  })
})
