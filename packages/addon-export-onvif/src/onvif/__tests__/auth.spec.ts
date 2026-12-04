/** Authentication refuses replays, stale tokens and an empty username. */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { Authenticator } from '../auth.js'

const CREDS = { username: 'nvr', password: 'secret' }

function ws(opts: {
  created?: Date
  nonce?: Buffer
  type?: 'digest' | 'text'
  password?: string
}): string {
  const created = (opts.created ?? new Date()).toISOString()
  const nonce = opts.nonce ?? Buffer.from('0123456789abcdef')
  const password = opts.password ?? CREDS.password
  const digest = createHash('sha1').update(nonce).update(created).update(password).digest('base64')
  const type = opts.type ?? 'digest'
  const typeAttr =
    type === 'text'
      ? 'Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText"'
      : 'Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest"'
  const value = type === 'text' ? password : digest
  return `<s:Header><Security><UsernameToken><Username>${CREDS.username}</Username><Password ${typeAttr}>${value}</Password><Nonce>${nonce.toString('base64')}</Nonce><Created>${created}</Created></UsernameToken></Security></s:Header>`
}

const verify = (auth: Authenticator, body: string) =>
  auth.verify({ method: 'POST', body, authorization: undefined })

describe('authentication', () => {
  it('accepts a fresh WS-Security digest once and refuses its replay', () => {
    const auth = new Authenticator(CREDS)
    const body = ws({})
    expect(verify(auth, body)).toBe('ok')
    expect(verify(auth, body)).toBe('denied')
  })

  it('refuses a token created outside the freshness window', () => {
    const auth = new Authenticator(CREDS)
    expect(verify(auth, ws({ created: new Date(Date.now() - 10 * 60_000) }))).toBe('denied')
    expect(
      verify(
        auth,
        ws({ created: new Date(Date.now() + 10 * 60_000), nonce: Buffer.from('another-nonce-xx') }),
      ),
    ).toBe('denied')
  })

  it('takes the plaintext password only when the token says PasswordText', () => {
    const auth = new Authenticator(CREDS)
    expect(verify(auth, ws({ type: 'text' }))).toBe('ok')
    const untyped = `<s:Header><Security><UsernameToken><Username>nvr</Username><Password>secret</Password></UsernameToken></Security></s:Header>`
    expect(verify(auth, untyped)).toBe('denied')
  })

  it('an empty username is never open', () => {
    const auth = new Authenticator({ username: '', password: '' })
    expect(auth.verify({ method: 'POST', body: '', authorization: undefined })).not.toBe('ok')
  })

  it('refuses a replayed HTTP Digest request and accepts a rising nc', () => {
    const auth = new Authenticator(CREDS)
    const header = auth.challengeHeaders()[0] ?? ''
    const nonce = /nonce="([^"]+)"/.exec(header)?.[1] ?? ''
    const md5 = (t: string): string => createHash('md5').update(t).digest('hex')
    const answer = (nc: string): string => {
      const ha1 = md5(`nvr:ONVIF:secret`)
      const ha2 = md5('POST:/onvif/device_service')
      const response = md5(`${ha1}:${nonce}:${nc}:cn:auth:${ha2}`)
      return `Digest username="nvr", realm="ONVIF", nonce="${nonce}", uri="/onvif/device_service", qop=auth, nc=${nc}, cnonce="cn", response="${response}"`
    }
    const ask = (nc: string) => auth.verify({ method: 'POST', body: '', authorization: answer(nc) })
    expect(ask('00000001')).toBe('ok')
    // A replay is answered with a fresh, stale=true challenge so the client retries.
    expect(ask('00000001')).toBe('stale')
    expect(auth.challengeHeaders(true)[0]).toContain('stale=true')
    expect(auth.challengeHeaders()[0]).not.toContain('stale')
    expect(ask('00000002')).toBe('ok')
  })
})
