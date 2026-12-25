import { describe, it, expect } from 'vitest'
import { maskUrlCredentials, maskUrlCredentialsDeep, maskUrlsInText } from '../mask-url.js'

describe('maskUrlCredentials', () => {
  it('returns the input unchanged when no credentials present', () => {
    expect(maskUrlCredentials('rtsp://192.168.10.170:554/h264Preview_01_main')).toBe(
      'rtsp://192.168.10.170:554/h264Preview_01_main',
    )
  })

  it('strips userinfo (user:pass@host)', () => {
    expect(
      maskUrlCredentials('rtsp://admin:secret@192.168.10.170:554/Streaming/Channels/101'),
    ).toBe('rtsp://192.168.10.170:554/Streaming/Channels/101')
  })

  it('strips userinfo when only username is present', () => {
    expect(maskUrlCredentials('http://user@example.com/feed')).toBe('http://example.com/feed')
  })

  it('masks credential-shaped query params (case-insensitive)', () => {
    // Reolink RTMP shape — credentials in query string, not userinfo.
    const masked = maskUrlCredentials(
      'rtmp://192.168.10.170:1935/bcs/channel0_main.bcs?channel=0&stream=0&user=admin&password=secret-redacted',
    )
    expect(masked).not.toContain('secret-redacted')
    expect(masked).not.toContain('admin')
    expect(masked).toContain('user=***')
    expect(masked).toContain('password=***')
    // Non-credential params are preserved verbatim.
    expect(masked).toContain('channel=0')
    expect(masked).toContain('stream=0')
  })

  it('masks tokens / api keys / auth headers in query', () => {
    const masked = maskUrlCredentials(
      'https://api.example.com/v1/cameras?token=abc123&apikey=xyz789&bearer=foo&authToken=bar',
    )
    expect(masked).not.toMatch(/abc123|xyz789|foo|bar/)
    expect(masked).toContain('token=***')
    expect(masked).toContain('apikey=***')
    expect(masked).toContain('bearer=***')
    expect(masked).toContain('authToken=***')
  })

  it('masks common variants: pwd, pass, secret', () => {
    const masked = maskUrlCredentials('http://device.local/api?usr=alice&pwd=hunter2&secret=shh')
    expect(masked).toContain('usr=***')
    expect(masked).toContain('pwd=***')
    expect(masked).toContain('secret=***')
    expect(masked).not.toContain('hunter2')
    expect(masked).not.toContain('shh')
  })

  it('case-insensitive param name matching', () => {
    const masked = maskUrlCredentials('http://x/y?Password=p1&UserName=u1&API_KEY=k1')
    expect(masked).toContain('Password=***')
    expect(masked).toContain('UserName=***')
    expect(masked).toContain('API_KEY=***')
  })

  it('combines userinfo stripping + query-param masking', () => {
    const masked = maskUrlCredentials('rtsp://admin:secret@cam.local/stream?token=xyz&codec=h264')
    expect(masked).not.toContain('secret')
    expect(masked).not.toContain('xyz')
    expect(masked).toContain('rtsp://cam.local/stream')
    expect(masked).toContain('token=***')
    expect(masked).toContain('codec=h264')
  })

  it('returns the original string unchanged when input is not a valid URL', () => {
    expect(maskUrlCredentials('not-a-url')).toBe('not-a-url')
    expect(maskUrlCredentials('')).toBe('')
  })

  it('leaves non-credential params untouched (no false positives)', () => {
    const masked = maskUrlCredentials(
      'http://api.example.com/search?q=admin&user_id=42&topic=password-reset',
    )
    // `q`, `user_id`, `topic` are NOT credential names — preserve verbatim.
    // (`user_id` ends in `_id` so it's an entity ref, not a credential.)
    expect(masked).toContain('q=admin')
    expect(masked).toContain('user_id=42')
    expect(masked).toContain('topic=password-reset')
  })

  it('masks the one-time sign-in hand-off params: bridge, code, state, challenge, link', () => {
    const masked = maskUrlCredentials(
      'https://hub.example/api/auth/sso/finish?bridge=eyJ.abc.def&popup=1',
    )
    expect(masked).not.toContain('eyJ.abc.def')
    expect(masked).toContain('bridge=***')
    expect(masked).toContain('popup=1')
    const callback = maskUrlCredentials(
      'https://hub.example/addon/auth-oidc/a/callback?code=CODE123&state=STATE456',
    )
    expect(callback).not.toContain('CODE123')
    expect(callback).not.toContain('STATE456')
  })

  it('masks the native app PKCE challenge on the app sign-in start (D858)', () => {
    const start = maskUrlCredentials(
      'https://hub.example/addon/auth-oidc/a/start?app=1&code_challenge=CHAL789&code_challenge_method=S256&state=APPSTATE',
    )
    expect(start).not.toContain('CHAL789')
    expect(start).not.toContain('APPSTATE')
    expect(start).toContain('code_challenge_method=S256')
    expect(maskUrlCredentials('https://hub.example/auth/app/confirm?confirm=TOK123')).not.toContain(
      'TOK123',
    )
  })

  it('masks a RELATIVE URL too (request logs carry paths, not absolute URLs)', () => {
    const masked = maskUrlCredentials('/api/auth/sso/finish?bridge=eyJ.abc.def&popup=1')
    expect(masked).toBe('/api/auth/sso/finish?bridge=***&popup=1')
  })

  it('masks the signature of an expiring link (D1254)', () => {
    const address = 'https://hub.example/addon/media-library/link/file/m7?u=ann&exp=9&sig=SIGN123'
    const masked = maskUrlCredentials(address)
    expect(masked).not.toContain('SIGN123')
    expect(masked).toContain('exp=9')
  })
})

describe('an address that cannot be read as one', () => {
  it.each([
    ['rtsp://admin:pa#ss@cam.test/live', 'rtsp://***@cam.test/live'],
    ['rtsp://admin:pa/ss@cam.test/live', 'rtsp://***@cam.test/live'],
    ['rtsp://admin:pa?ss@cam.test/live', 'rtsp://***@cam.test/live'],
    ['http://admin:p@a#ss@cam.test/live', 'http://***@cam.test/live'],
    // A password that starts with digits passes for a port.
    ['rtsp://admin:12#ss@cam.test/live', 'rtsp://***@cam.test/live'],
    ['http://admin:12/ss@cam.test/live?pwd=ss', 'http://***@cam.test/live?pwd=***'],
    // Cut before its host.
    ['rtsp://admin:pass', 'rtsp://***'],
  ])('shows nothing of the login: %s', (address, shown) => {
    expect(maskUrlCredentials(address)).toBe(shown)
    expect(maskUrlCredentialsDeep({ list: [address] })).toEqual({ list: [shown] })
  })

  it.each([
    'rtsp://192.168.10.5:554/cam@main',
    'http://localhost:8080/@me',
    'http://[::1]:8080/@me',
    'https://social.test/@me',
    'https://cam.test:8443/live?channel=1#top',
  ])('leaves a good address alone: %s', (address) => {
    expect(maskUrlCredentials(address)).toBe(address)
  })

  it('leaves the path of an address with a login at a known host', () => {
    expect(maskUrlCredentials('rtsp://a:b@192.168.10.5:554/cam@main')).toBe(
      'rtsp://192.168.10.5:554/cam@main',
    )
  })

  it('masks an address inside another one', () => {
    for (const src of ['rtsp://admin:hunter2@cam.test/live', '/snap?token=hunter2']) {
      const nested = `http://hub.test/api?w=1&src=${encodeURIComponent(src)}`
      expect(decodeURIComponent(maskUrlCredentials(nested))).not.toContain('hunter2')
    }
  })
})

describe('credential names of cameras and signed links', () => {
  it.each([
    'psw',
    'pswd',
    'passphrase',
    'loginpas',
    'loginuse',
    'authSig',
    'X-Amz-Signature',
  ])('masks %s', (name) => {
    expect(maskUrlCredentials(`http://cam.test/a?${name}=hunter2&w=1`)).toBe(
      `http://cam.test/a?${name}=***&w=1`,
    )
  })
})

describe('maskUrlsInText', () => {
  it.each([
    ['/api/proxy/player?token=abc&cache=9', '/api/proxy/player?token=***&cache=9'],
    ['api/proxy/player?token=abc&cache=9', 'api/proxy/player?token=***&cache=9'],
    ['//cdn.test/a.jpg?token=abc', '//cdn.test/a.jpg?token=***'],
    ['?cache=9&token=abc', '?cache=9&token=***'],
    ['/done#access_token=abc', '/done#access_token=***'],
  ])('masks a relative address: %s', (address, shown) => {
    expect(maskUrlsInText(address)).toBe(shown)
    expect(maskUrlCredentialsDeep({ currentMedia: { imageUrl: address } })).toEqual({
      currentMedia: { imageUrl: shown },
    })
  })

  it('masks the addresses in a sentence, and keeps the sentence', () => {
    expect(maskUrlsInText('no answer from rtsp://admin:hunter2@cam.test/live after 5 s')).toBe(
      'no answer from rtsp://cam.test/live after 5 s',
    )
    expect(maskUrlsInText('GET /snap.cgi?usr=ann&psw=hunter2 failed')).toBe(
      'GET /snap.cgi?usr=***&psw=*** failed',
    )
    expect(maskUrlsInText('rtsp://admin:hun ter2@cam.test/live')).toBe('rtsp://***@cam.test/live')
  })

  it.each([
    'What is the code? 42',
    'token=abc',
    'Read https://docs.test/help for more, or write to me@docs.test',
    'https://docs.test: no answer, ask me@docs.test',
    'a :// b',
    'Rock & Roll = fun',
    'user@docs.test',
    '12:30#4@home',
    '',
  ])('leaves ordinary text alone: %s', (text) => {
    expect(maskUrlsInText(text)).toBe(text)
  })
})
