import { OAUTH_CONFIRM_HEADER, oauthConfirmPath } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CODE_SIGN_IN_INTERVAL_MS,
  CONFIRM_MS,
  REDIRECT_ATTEMPT_MS,
  SUBSCRIPTIONS_FRESH_MS,
  YOUTUBE_CALLBACK_PATH,
  YOUTUBE_CONFIRM_PATH,
} from '../youtube/accounts.js'
import { RETURN_COOKIE } from '../youtube/index.js'
import { YOUTUBE_READONLY_SCOPE } from '../youtube/oauth.js'
import { FakeBrowser } from './youtube-browser.js'
import { channelId, videoId } from './youtube-fake.js'
import { ANN, BEA, KID, youtubeRig, type YoutubeRig } from './youtube-rig.js'

const RETURN = 'https://home.example.org/addon/media-library/youtube/oauth/callback'
const CONFIRM_PAGE =
  'https://home.example.org/sso-complete#return=oauth&status=confirm&addon=media-library&integration=youtube'
const CONFIRM_HEADERS: Record<string, string> = { [OAUTH_CONFIRM_HEADER]: '1' }

describe('YouTube in Media: a person’s own Google account', () => {
  let rig: YoutubeRig
  beforeEach(async () => {
    rig = await youtubeRig()
    rig.google.addChannel(1)
    rig.google.addChannel(2)
    rig.google.addChannel(3)
    rig.google.subscriptions = [channelId(1), channelId(2)]
    rig.state.names.set('ann', 'Ann Example')
  })
  afterEach(() => rig.close())

  const provider = () => rig.youtube.provider
  const browser = (): FakeBrowser => new FakeBrowser(() => rig.youtube.routes)

  const useWebClient = (): void => {
    rig.state.settings = { ...rig.state.settings, clientKind: 'web' }
    rig.state.publicOrigin = 'https://home.example.org'
  }

  /** Start the ordinary sign-in; the fake Google will hand back a code named after the person. */
  const startRedirect = async (
    caller = ANN,
  ): Promise<{ attemptId: string; state: string; code: string }> => {
    const started = await provider().startSignIn({ caller })
    if (started.mode !== 'redirect') throw new Error(`mode ${started.mode}`)
    const code = `code-for-${caller.userId}`
    rig.google.authCode = code
    return {
      attemptId: started.attemptId,
      state: new URL(started.url).searchParams.get('state') ?? '',
      code,
    }
  }

  const arrive = (from: FakeBrowser, query: Record<string, string>) =>
    from.call('GET', YOUTUBE_CALLBACK_PATH, { query })
  const view = (from: FakeBrowser) => from.call('GET', YOUTUBE_CONFIRM_PATH)
  const answer = (from: FakeBrowser, accept: boolean, headers = CONFIRM_HEADERS) =>
    from.call('POST', YOUTUBE_CONFIRM_PATH, { body: { accept }, headers })
  const signInOf = (attemptId: string, caller = ANN) => provider().getSignIn({ caller, attemptId })

  /** Hold every answer of the fake Google until the returned function is called. */
  const holdGoogle = (): (() => void) => {
    let release = (): void => undefined
    rig.google.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    return () => {
      rig.google.hold = null
      release()
    }
  }

  it('links with a code on a hub without a public address, asking Google no faster than allowed, and names the Google account that was linked', async () => {
    const started = await provider().startSignIn({ caller: ANN })
    if (started.mode !== 'code') throw new Error(started.mode)
    expect(started).toMatchObject({
      verificationUrl: 'https://www.google.com/device',
      userCode: 'ABCD-EFGH',
      pollSec: 5,
    })
    const device = rig.google.calls.find((call) => call.resource === 'device/code')
    expect(new URLSearchParams(device?.body).get('scope')).toBe(YOUTUBE_READONLY_SCOPE)
    // Asked at once: Google is not called before its interval has passed.
    expect(await signInOf(started.attemptId)).toEqual({ state: 'waiting', accountName: null })
    expect(rig.google.count('token')).toBe(0)
    rig.state.now += 5000
    expect(await signInOf(started.attemptId)).toEqual({ state: 'waiting', accountName: null })
    expect(rig.google.count('token')).toBe(1)
    // Another person cannot follow or finish it.
    expect(await signInOf(started.attemptId, BEA)).toEqual({ state: 'unknown', accountName: null })
    rig.google.deviceApproved = 'approved'
    rig.state.now += 5000
    expect(await signInOf(started.attemptId)).toEqual({
      state: 'connected',
      accountName: 'Ann on YouTube',
    })
    expect(rig.state.accounts.map((account) => account.userId)).toEqual(['ann'])
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({
      account: 'connected',
      accountName: 'Ann on YouTube',
      signIn: 'code',
    })
    expect(await provider().getOverview({ caller: BEA })).toMatchObject({
      account: 'none',
      accountName: null,
    })
  })

  it('shows the name of a Google account as plain text, without control or bidirectional characters', async () => {
    rig.google.ownChannelTitle = 'Ann\u202E\u0007 on\nYouTube'
    const started = await provider().startSignIn({ caller: ANN })
    if (started.mode !== 'code') throw new Error(started.mode)
    rig.google.deviceApproved = 'approved'
    rig.state.now += 5000
    expect(await signInOf(started.attemptId)).toEqual({
      state: 'connected',
      accountName: 'Ann on YouTube',
    })
  })

  it('says when the person refused at Google', async () => {
    const started = await provider().startSignIn({ caller: ANN })
    if (started.mode !== 'code') throw new Error(started.mode)
    rig.google.deviceApproved = 'denied'
    rig.state.now += 5000
    expect(await signInOf(started.attemptId)).toEqual({ state: 'denied', accountName: null })
    expect(rig.state.accounts).toEqual([])
  })

  it('needs a Google client, and a web client needs a public https host name', async () => {
    rig.state.settings = { ...rig.state.settings, clientId: '' }
    expect(await provider().startSignIn({ caller: ANN })).toEqual({
      mode: 'refused',
      reason: 'no-client',
    })
    rig.state.settings = {
      ...rig.state.settings,
      clientId: rig.google.client.id,
      clientKind: 'web',
    }
    for (const origin of [null, 'http://home.example.org', 'https://203.0.113.7', 'https://hub']) {
      rig.state.publicOrigin = origin
      expect(await provider().startSignIn({ caller: ANN })).toEqual({
        mode: 'refused',
        reason: 'no-public-address',
      })
      expect(await provider().getOverview({ caller: ANN })).toMatchObject({ signIn: 'unavailable' })
    }
    expect(await provider().getSetup({ caller: ANN })).toMatchObject({
      clientToCreate: 'tv',
      returnAddress: null,
    })
    rig.state.publicOrigin = 'https://home.example.org'
    expect(await provider().getSetup({ caller: ANN })).toMatchObject({
      clientToCreate: 'web',
      client: { kind: 'web', set: true },
      returnAddress: RETURN,
    })
  })

  it('refuses the sign-in methods to a person held to an age limit, each in its own shape', async () => {
    rig.state.limits.set('kid', 12)
    expect(await provider().startSignIn({ caller: KID })).toEqual({
      mode: 'refused',
      reason: 'age-limit',
    })
    // An attempt of somebody else, and one that does not exist, say the same thing to them.
    const started = await provider().startSignIn({ caller: ANN })
    if (started.mode !== 'code') throw new Error(started.mode)
    expect(await signInOf(started.attemptId, KID)).toEqual({
      state: 'age-limit',
      accountName: null,
    })
    expect(await signInOf('made-up', KID)).toEqual({ state: 'age-limit', accountName: null })
    expect(rig.google.count('token')).toBe(0)
  })

  it('asks Google for the ordinary sign-in with a state and the client secret, and with nothing Google does not document for a web client', async () => {
    useWebClient()
    const started = await provider().startSignIn({ caller: ANN })
    if (started.mode !== 'redirect') throw new Error(started.mode)
    const url = new URL(started.url)
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    const asked = Object.fromEntries(url.searchParams)
    expect(asked).toMatchObject({
      client_id: rig.google.client.id,
      redirect_uri: RETURN,
      response_type: 'code',
      scope: YOUTUBE_READONLY_SCOPE,
      access_type: 'offline',
    })
    expect(asked['state']?.length).toBeGreaterThanOrEqual(32)
    expect(Object.keys(asked).sort()).toEqual([
      'access_type',
      'client_id',
      'prompt',
      'redirect_uri',
      'response_type',
      'scope',
      'state',
    ])
    expect(started.url).not.toContain(rig.google.client.secret)
    rig.google.authCode = 'the-code'
    await arrive(browser(), { state: asked['state'] ?? '', code: 'the-code' })
    const exchange = rig.google.calls.find((call) => call.resource === 'token')
    expect(Object.fromEntries(new URLSearchParams(exchange?.body))).toEqual({
      client_id: rig.google.client.id,
      client_secret: rig.google.client.secret,
      code: 'the-code',
      redirect_uri: RETURN,
      grant_type: 'authorization_code',
    })
  })

  it('links nothing when Google returns: the one who signed in there sees the home account and confirms', async () => {
    useWebClient()
    const { attemptId, state, code } = await startRedirect()
    const phone = browser()
    const landed = await arrive(phone, { state, code })
    // The result page, told only that a confirmation is asked: no code, no cookie value.
    expect(landed.location).toBe(CONFIRM_PAGE)
    expect(landed.headers['cache-control']).toBe('no-store')
    expect(rig.state.accounts).toEqual([])
    expect(await signInOf(attemptId)).toEqual({ state: 'confirming', accountName: null })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({ account: 'none' })
    // The cookie of the return: one browser, not readable by a page, sent to this route only.
    const [cookie = ''] = phone.setCookies
    const ticket = phone.cookies.get(RETURN_COOKIE) ?? ''
    expect(ticket.length).toBeGreaterThanOrEqual(40)
    expect(landed.location).not.toContain(ticket)
    expect(cookie.split('; ').slice(1).sort()).toEqual([
      'HttpOnly',
      `Max-Age=${String(CONFIRM_MS / 1000)}`,
      'Path=/addon/media-library/youtube/oauth',
      'SameSite=Strict',
      'Secure',
    ])
    expect(oauthConfirmPath('media-library', 'youtube')).toBe(
      `/addon/media-library${YOUTUBE_CONFIRM_PATH}`,
    )
    // What the page shows: whose home account, and which Google account.
    expect(await view(phone)).toMatchObject({
      status: 200,
      body: { person: 'Ann Example', account: 'Ann on YouTube' },
    })
    expect(rig.state.accounts).toEqual([])
    expect(await answer(phone, true)).toMatchObject({ status: 200, body: { status: 'success' } })
    expect(rig.state.accounts.map((account) => account.userId)).toEqual(['ann'])
    expect(rig.google.revoked).toEqual([])
    expect(await signInOf(attemptId)).toEqual({ state: 'connected', accountName: 'Ann on YouTube' })
    // Answered once: the cookie is taken back and a second answer finds nothing.
    expect(phone.cookies.has(RETURN_COOKIE)).toBe(false)
    expect((await view(phone)).status).toBe(404)
    phone.cookies.set(RETURN_COOKIE, ticket)
    expect(await answer(phone, true)).toMatchObject({
      body: { status: 'error', reason: 'invalid_state' },
    })
  })

  it('revokes the sign-in at Google when the one who returned refuses', async () => {
    useWebClient()
    const { attemptId, state, code } = await startRedirect()
    const phone = browser()
    await arrive(phone, { state, code })
    expect(await answer(phone, false)).toMatchObject({
      body: { status: 'error', reason: 'access_denied' },
    })
    expect(rig.state.accounts).toEqual([])
    expect(rig.google.revoked).toHaveLength(1)
    expect(rig.google.refreshTokens.size).toBe(0)
    expect(await signInOf(attemptId)).toEqual({ state: 'denied', accountName: null })
  })

  it('revokes a return nobody confirmed in time', async () => {
    useWebClient()
    const { attemptId, state, code } = await startRedirect()
    const phone = browser()
    await arrive(phone, { state, code })
    rig.state.now += CONFIRM_MS + 1000
    expect((await view(phone)).status).toBe(404)
    expect(rig.google.revoked).toHaveLength(1)
    expect(await answer(phone, true)).toMatchObject({
      body: { status: 'error', reason: 'invalid_state' },
    })
    expect(rig.state.accounts).toEqual([])
    expect(await signInOf(attemptId)).toEqual({ state: 'expired', accountName: null })
  })

  it('answers only the browser that returned, and only a request a page of another site cannot make', async () => {
    useWebClient()
    const { state, code } = await startRedirect()
    const phone = browser()
    await arrive(phone, { state, code })
    const other = browser()
    expect((await view(other)).status).toBe(404)
    expect((await answer(other, true)).status).toBe(400)
    other.cookies.set(RETURN_COOKIE, 'a-guess')
    expect(await answer(other, true)).toMatchObject({ body: { reason: 'invalid_state' } })
    // The returning browser itself, without the header or with a body that is not a choice.
    expect((await answer(phone, true, {})).status).toBe(400)
    expect(
      (await phone.call('POST', YOUTUBE_CONFIRM_PATH, { body: {}, headers: CONFIRM_HEADERS }))
        .status,
    ).toBe(400)
    expect(rig.state.accounts).toEqual([])
    // None of those used the return up.
    expect(await answer(phone, true)).toMatchObject({ body: { status: 'success' } })
    expect(rig.state.accounts).toHaveLength(1)
  })

  it('confirms nothing when the home account cannot be named', async () => {
    useWebClient()
    const { state, code } = await startRedirect()
    const phone = browser()
    await arrive(phone, { state, code })
    rig.state.people = new Error('directory down')
    expect((await view(phone)).status).toBe(404)
  })

  it('accepts a state once, even while its first arrival is still being exchanged, and never one it did not give', async () => {
    useWebClient()
    const { state, code } = await startRedirect()
    expect((await arrive(browser(), { state: 'made-up', code })).location).toContain(
      'status=error&addon=media-library&reason=invalid_state',
    )
    const release = holdGoogle()
    const phone = browser()
    const first = arrive(phone, { state, code })
    await vi.waitFor(() => expect(rig.google.count('token')).toBe(1))
    const second = await arrive(browser(), { state, code })
    expect(second.location).toContain('reason=invalid_state')
    expect(second.headers['set-cookie']).toBeUndefined()
    release()
    expect((await first).location).toBe(CONFIRM_PAGE)
    expect(rig.google.count('token')).toBe(1)
    expect((await arrive(browser(), { state, code })).location).toContain('reason=invalid_state')
  })

  it('ends an attempt nobody returned from in time', async () => {
    useWebClient()
    const { attemptId, state, code } = await startRedirect()
    rig.state.now += REDIRECT_ATTEMPT_MS + 1000
    expect((await arrive(browser(), { state, code })).location).toContain('reason=invalid_state')
    expect(rig.google.count('token')).toBe(0)
    expect(await signInOf(attemptId)).toEqual({ state: 'expired', accountName: null })
  })

  it('refuses a code Google does not know', async () => {
    useWebClient()
    const { state } = await startRedirect()
    const landed = await arrive(browser(), { state, code: 'not-the-code' })
    expect(landed.location).toContain('reason=exchange_failed')
    expect(landed.headers['set-cookie']).toBeUndefined()
    expect(rig.state.accounts).toEqual([])
  })

  it('keeps the sign-in for the person who started, and a new attempt ends the one before, a return waiting for its confirmation included', async () => {
    useWebClient()
    const first = await startRedirect(ANN)
    const second = await startRedirect(ANN)
    expect((await arrive(browser(), { state: first.state, code: first.code })).location).toContain(
      'reason=invalid_state',
    )
    const phone = browser()
    expect((await arrive(phone, { state: second.state, code: second.code })).location).toBe(
      CONFIRM_PAGE,
    )
    const third = await startRedirect(ANN)
    expect(rig.google.revoked).toHaveLength(1)
    expect(await answer(phone, true)).toMatchObject({ body: { reason: 'invalid_state' } })
    expect(rig.state.accounts).toEqual([])
    const beaPhone = browser()
    const bea = await startRedirect(BEA)
    await arrive(beaPhone, { state: bea.state, code: bea.code })
    expect(await view(beaPhone)).toMatchObject({ body: { person: 'bea' } })
    await answer(beaPhone, true)
    expect(rig.state.accounts.map((account) => account.userId)).toEqual(['bea'])
    expect(await signInOf(third.attemptId)).toEqual({ state: 'waiting', accountName: null })
    expect(await signInOf(bea.attemptId, ANN)).toEqual({ state: 'unknown', accountName: null })
  })

  it('says access_denied when the person refused on Google’s page', async () => {
    useWebClient()
    const { state } = await startRedirect()
    expect((await arrive(browser(), { state, error: 'access_denied' })).location).toContain(
      'reason=access_denied',
    )
  })

  it('limits every public route of the sign-in per client address', () => {
    expect(
      rig.youtube.routes.map((route) => [route.method, route.path, route.access, route.rateLimit]),
    ).toEqual([
      ['GET', YOUTUBE_CALLBACK_PATH, 'public', 'auth'],
      ['GET', YOUTUBE_CONFIRM_PATH, 'public', 'auth'],
      ['POST', YOUTUBE_CONFIRM_PATH, 'public', 'auth'],
    ])
  })

  const link = async (caller = ANN): Promise<void> => {
    // A person starts one code sign-in per interval.
    rig.state.now += CODE_SIGN_IN_INTERVAL_MS
    const started = await provider().startSignIn({ caller })
    if (started.mode !== 'code') throw new Error(started.mode)
    rig.google.deviceApproved = 'approved'
    rig.state.now += 5000
    await provider().getSignIn({ caller, attemptId: started.attemptId })
  }

  it('reads the subscriptions about once an hour, with the person’s own sign-in', async () => {
    expect(await provider().listSubscriptions({ caller: ANN })).toEqual({
      ok: false,
      reason: 'no-account',
    })
    await link()
    const list = await provider().listSubscriptions({ caller: ANN })
    if (!list.ok) throw new Error(list.reason)
    expect(list.channels.map((channel) => channel.title)).toEqual(['Channel 1', 'Channel 2'])
    expect(rig.google.count('subscriptions')).toBe(1)
    await provider().listSubscriptions({ caller: ANN })
    expect(rig.google.count('subscriptions')).toBe(1)
    rig.state.now += SUBSCRIPTIONS_FRESH_MS + 1000
    await provider().listSubscriptions({ caller: ANN })
    expect(rig.google.count('subscriptions')).toBe(2)
    // The access token had run out meanwhile: it was renewed, not asked of the person.
    expect(
      rig.google.calls.filter((call) => call.body.includes('grant_type=refresh_token')),
    ).toHaveLength(1)
    // Each read is counted with the day's other reads: the account's name once, then two lists.
    const status = await provider().getOverview({ caller: ANN })
    if (!status.ok) throw new Error(status.reason)
    expect(status.quota.reads.used).toBe(3)
    expect(await provider().listSubscriptions({ caller: BEA })).toEqual({
      ok: false,
      reason: 'no-account',
    })
  })

  it('reads one person’s subscriptions once when they are asked for twice at the same time', async () => {
    await link()
    const release = holdGoogle()
    const both = Promise.all([
      provider().listSubscriptions({ caller: ANN }),
      provider().listSubscriptions({ caller: ANN }),
    ])
    await vi.waitFor(() => expect(rig.google.count('subscriptions')).toBe(1))
    release()
    const [one, two] = await both
    expect(one).toEqual(two)
    expect(one.ok).toBe(true)
    expect(rig.google.count('subscriptions')).toBe(1)
  })

  it('drops what was read of the account linked before as soon as another one is linked', async () => {
    await link()
    const before = await provider().listSubscriptions({ caller: ANN })
    if (!before.ok) throw new Error(before.reason)
    expect(before.channels.map((channel) => channel.channelId)).toEqual([
      channelId(1),
      channelId(2),
    ])
    // Another Google account, linked within the hour the first list is good for.
    rig.google.subscriptions = [channelId(3)]
    rig.google.ownChannelTitle = 'Another account'
    await link()
    const after = await provider().listSubscriptions({ caller: ANN })
    if (!after.ok) throw new Error(after.reason)
    expect(after.channels.map((channel) => channel.channelId)).toEqual([channelId(3)])
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({
      accountName: 'Another account',
    })
    expect(rig.state.accounts).toHaveLength(1)
  })

  it('asks for a new sign-in when Google no longer accepts the stored one', async () => {
    await link()
    rig.google.refreshTokens.clear()
    rig.state.now += SUBSCRIPTIONS_FRESH_MS * 2
    expect(await provider().listSubscriptions({ caller: ANN })).toEqual({
      ok: false,
      reason: 'needs-sign-in',
    })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({
      account: 'needs-sign-in',
    })
  })

  it('asks for a new sign-in only when the sign-in is the reason Google refused', async () => {
    await link()
    // Google will not show this list: nothing is wrong with the sign-in.
    rig.google.forbidden.set('subscriptions', 'subscriptionForbidden')
    expect(await provider().listSubscriptions({ caller: ANN })).toEqual({
      ok: false,
      reason: 'unreachable',
      until: null,
    })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({ account: 'connected' })
    // The API is switched off in the project: the administrator's to fix, said by name.
    rig.google.forbidden.clear()
    rig.google.apiDisabled = true
    expect(await provider().listSubscriptions({ caller: ANN })).toEqual({
      ok: false,
      reason: 'api-not-enabled',
      until: null,
    })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({
      account: 'connected',
      key: 'set',
    })
    // The sign-in lacks the permission: only signing in again gives it.
    rig.google.apiDisabled = false
    rig.google.forbidden.set('subscriptions', 'insufficientPermissions')
    expect(await provider().listSubscriptions({ caller: ANN })).toEqual({
      ok: false,
      reason: 'needs-sign-in',
    })
    expect(await provider().getOverview({ caller: ANN })).toMatchObject({
      account: 'needs-sign-in',
    })
  })

  it('disconnects here and revokes at Google', async () => {
    await link()
    const [account] = rig.state.accounts
    await provider().listSubscriptions({ caller: ANN })
    expect(await provider().disconnectAccount({ caller: ANN })).toEqual({
      disconnected: true,
      revoked: true,
    })
    expect(rig.google.revoked).toEqual([account?.refreshToken])
    expect(rig.state.accounts).toEqual([])
    expect(await provider().listSubscriptions({ caller: ANN })).toEqual({
      ok: false,
      reason: 'no-account',
    })
    expect(await provider().disconnectAccount({ caller: ANN })).toEqual({
      disconnected: false,
      revoked: false,
    })
  })

  it('forgets the account here even when Google cannot be told', async () => {
    await link()
    rig.google.down = true
    expect(await provider().disconnectAccount({ caller: ANN })).toEqual({
      disconnected: true,
      revoked: false,
    })
    expect(rig.state.accounts).toEqual([])
  })

  it('removes a removed person’s sign-in, revoked at Google', async () => {
    await link()
    const [account] = rig.state.accounts
    rig.state.people = ['bea', 'root']
    await rig.youtube.schedule.run()
    expect(rig.state.accounts).toHaveLength(1)
    await rig.youtube.schedule.run()
    expect(rig.state.accounts).toEqual([])
    expect(rig.google.revoked).toEqual([account?.refreshToken])
  })

  it('puts no secret in an address or a log line', async () => {
    useWebClient()
    const { state, code } = await startRedirect()
    const phone = browser()
    const landed = await arrive(phone, { state, code })
    const ticket = phone.cookies.get(RETURN_COOKIE) ?? 'no-ticket'
    await answer(phone, true)
    await provider().listSubscriptions({ caller: ANN })
    const [account] = rig.state.accounts
    await provider().disconnectAccount({ caller: ANN })
    const secrets = [
      rig.google.client.secret,
      code,
      ticket,
      ...rig.google.revoked,
      ...[...rig.google.accessTokens],
      account?.refreshToken ?? 'refresh-token-',
    ]
    expect(rig.google.calls.length).toBeGreaterThan(2)
    const addresses = [...rig.google.calls.map((call) => call.url), landed.location].join('\n')
    const logged = JSON.stringify(rig.logger.lines)
    for (const secret of secrets) {
      expect(addresses).not.toContain(secret)
      expect(logged).not.toContain(secret)
    }
  })

  it('keeps every call to Google on the origin it was made to, whatever Google redirects to', async () => {
    const elsewhere = 'https://elsewhere.example.net/x'
    const asked = (): string[] => rig.google.calls.map((call) => call.host)
    rig.google.redirects.set('device/code', elsewhere)
    expect(await provider().startSignIn({ caller: ANN })).toEqual({
      mode: 'refused',
      reason: 'unreachable',
    })
    rig.google.redirects.clear()
    rig.state.now += 60_000
    const started = await provider().startSignIn({ caller: ANN })
    if (started.mode !== 'code') throw new Error(started.mode)
    rig.google.redirects.set('token', elsewhere)
    rig.google.deviceApproved = 'approved'
    rig.state.now += 5000
    expect(await signInOf(started.attemptId)).toEqual({ state: 'waiting', accountName: null })
    rig.google.redirects.clear()
    rig.state.now += 5000
    expect(await signInOf(started.attemptId)).toMatchObject({ state: 'connected' })
    rig.google.redirects.set('revoke', elsewhere)
    expect(await provider().disconnectAccount({ caller: ANN })).toEqual({
      disconnected: true,
      revoked: false,
    })
    rig.google.redirects.set('videos', elsewhere)
    expect(await provider().getVideo({ caller: ANN, videoId: videoId(1) })).toMatchObject({
      ok: false,
      reason: 'unreachable',
    })
    expect(asked()).not.toContain('elsewhere.example.net')
  })

  /** A code sign-in the person approved at Google, ready to be asked about. */
  const approved = async (): Promise<string> => {
    const started = await provider().startSignIn({ caller: ANN })
    if (started.mode !== 'code') throw new Error(started.mode)
    rig.google.deviceApproved = 'approved'
    rig.state.now += 5000
    return started.attemptId
  }
  const reached = (seen: () => number): Promise<void> =>
    vi.waitFor(() => expect(seen()).toBeGreaterThan(0))

  it('asks Google once when a sign-in is polled twice at the same moment', async () => {
    const attemptId = await approved()
    await Promise.all([signInOf(attemptId), signInOf(attemptId)])
    expect(rig.google.count('token')).toBe(1)
  })

  it('asks Google once while its answer is still on the way, however long that takes', async () => {
    const attemptId = await approved()
    const release = holdGoogle()
    const first = signInOf(attemptId)
    await reached(() => rig.google.count('token'))
    rig.state.now += 60_000
    const second = signInOf(attemptId)
    release()
    await Promise.all([first, second])
    expect(rig.google.count('token')).toBe(1)
  })

  it.each([
    ['a disconnect', async () => void (await provider().disconnectAccount({ caller: ANN }))],
    ['a new sign-in', async () => void (await provider().startSignIn({ caller: ANN }))],
  ])('links nothing and revokes what Google gave when %s comes while the answer is on its way', async (_what, meanwhile) => {
    const attemptId = await approved()
    const release = holdGoogle()
    const polled = signInOf(attemptId)
    await reached(() => rig.google.count('token'))
    // Only the answer under way stays held.
    rig.google.hold = null
    rig.state.now += 60_000
    await meanwhile()
    release()
    expect(await polled).toEqual({ state: 'unknown', accountName: null })
    expect(rig.state.accounts).toEqual([])
    expect(rig.google.revoked).toHaveLength(1)
  })

  it('leaves no account behind when a disconnect comes while the account is being written', async () => {
    const attemptId = await approved()
    let release = (): void => undefined
    rig.state.holdWrite = new Promise<void>((resolve) => {
      release = resolve
    })
    const polled = signInOf(attemptId)
    await reached(() => rig.state.writes)
    rig.state.holdWrite = null
    const disconnected = provider().disconnectAccount({ caller: ANN })
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()
    await Promise.all([polled, disconnected])
    expect(rig.state.accounts).toEqual([])
    expect(rig.google.revoked).toHaveLength(1)
  })

  it.each([
    ['is held to an age limit', () => void rig.state.limits.set('ann', 12), 'access_denied'],
    ['lost the right to use Media', () => void rig.state.noMedia.add('ann'), 'access_denied'],
    [
      'has rights that cannot be read',
      () => void (rig.state.rightsUnreadable = true),
      'unavailable',
    ],
  ])('confirms nothing, and revokes the sign-in, when the person %s by then', async (_what, change, reason) => {
    useWebClient()
    const phone = browser()
    const started = await startRedirect()
    await arrive(phone, { state: started.state, code: started.code })
    change()
    expect(await answer(phone, true)).toMatchObject({ body: { status: 'error', reason } })
    expect(rig.state.accounts).toEqual([])
    expect(rig.google.revoked).toHaveLength(1)
  })

  it.each([
    ['is held to an age limit', () => void rig.state.limits.set('ann', 12), 'age-limit'],
    ['lost the right to use Media', () => void rig.state.noMedia.add('ann'), 'failed'],
    ['has rights that cannot be read', () => void (rig.state.rightsUnreadable = true), 'failed'],
  ])('links nothing at a poll, and revokes what Google gave, when the person %s by then', async (_what, change, state) => {
    const attemptId = await approved()
    const release = holdGoogle()
    const polled = signInOf(attemptId)
    await reached(() => rig.google.count('token'))
    change()
    release()
    expect(await polled).toEqual({ state, accountName: null })
    expect(rig.state.accounts).toEqual([])
    expect(rig.google.revoked).toHaveLength(1)
  })

  it('starts one code sign-in per person in each interval, and says when it is too soon', async () => {
    const codes = (): number => rig.google.count('device/code')
    const [first, second] = await Promise.all([
      provider().startSignIn({ caller: ANN }),
      provider().startSignIn({ caller: ANN }),
    ])
    expect([first.mode, second]).toEqual(['code', { mode: 'refused', reason: 'too-soon' }])
    expect(codes()).toBe(1)
    // Each person has an interval of their own.
    expect(await provider().startSignIn({ caller: BEA })).toMatchObject({ mode: 'code' })
    rig.state.now += CODE_SIGN_IN_INTERVAL_MS - 1
    expect(await provider().startSignIn({ caller: ANN })).toMatchObject({ reason: 'too-soon' })
    // A refusal leaves the attempt under way as it is.
    if (first.mode !== 'code') throw new Error(first.mode)
    expect(await signInOf(first.attemptId)).toMatchObject({ state: 'waiting' })
    rig.state.now += 1
    expect(await provider().startSignIn({ caller: ANN })).toMatchObject({ mode: 'code' })
    expect(codes()).toBe(3)
  })
})
