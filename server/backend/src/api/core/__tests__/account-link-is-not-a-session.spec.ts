/**
 * An account link (`oauth-access`) never becomes a login session (D895).
 *
 * A link acts for the person who consented to it, inside the grant they
 * consented to. It used to pass the "real user session" gates, because those
 * asked `userDelegated` (a session OR a link) instead of `interactive` (a
 * session): it could mint a `new-session` handoff code with a PKCE pair of its
 * own and redeem it for a full session of the linking user, an administrator's
 * included.
 *
 * Every principal here comes out of the REAL `createTrpcContext`, so the REAL
 * credential verifier, from a token the REAL AuthService signed. Hand-made
 * principals are what let the hole through: they said `userDelegated: false`
 * for "not a session", which a link never says.
 *
 * Disarm check: ask `userDelegated` in `real-user-session.ts` and every
 * SECURITY case below fails, the first ones by returning the session.
 */
import {
  ADMIN_SCOPE,
  buildDeviceSignatureMessage,
  makeInMemoryRecords,
  type IScopedLogger,
  type TokenScope,
} from '@dominevo/types'
import { TRPCError } from '@trpc/server'
import { describe, expect, it } from 'vitest'
import { newTestDevice } from '../../../auth/__tests__/device-test-kit.js'
import { sessionHarness } from '../../../auth/__tests__/session-test-harness.js'
import { DeviceEnrollProofs } from '../../../auth/device-enroll-proofs.js'
import { verifyPersonSession } from '../../../auth/person-session.js'
import { ExternalLinkIntents } from '../../../auth/external-link-intents.js'
import { NativeLinkCompletions } from '../../../auth/native-link-completions.js'
import { createSocketTicketStore } from '../../../auth/socket-ticket-store.js'
import { CredentialTokenService } from '../../../core/auth/credential-token.service.js'
import { HandoffCodeService, pkceChallenge } from '../../../core/auth/handoff-code.service.js'
import { coreAuthRecordKinds } from '../../../core/auth/record-kinds.js'
import { createTrpcContext, hubCredentialVerifier } from '../../trpc/trpc.context.js'
import { createAuthLimiters } from '../auth-limits.js'
import { createAuthRouter } from '../auth.router.js'

const VIEW_CAMS: TokenScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [5, 7] },
  access: ['view'],
}
const DAY = 86_400
const VERIFIER = 'v'.repeat(64)
const STATE = 'state-of-the-attacker'
const ROUTE = { addonId: 'demo', prefix: 'live' }
const PUBLIC_KEY = 'A'.repeat(120)

interface LogLine {
  readonly message: string
  readonly options: Parameters<IScopedLogger['warn']>[1]
}

function recordingLogger(lines: LogLine[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: (message, options) => {
      lines.push({ message, options })
    },
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** What a chain of calls ended in: a value, or the refusal the caller was given. */
type Outcome<T> = { readonly got: T } | { readonly refused: string }

async function outcomeOf<T>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { got: await run() }
  } catch (error: unknown) {
    if (error instanceof TRPCError) return { refused: error.code }
    throw error
  }
}

async function setup() {
  const users = [
    { id: 'u-root', username: 'root', isAdmin: true, password: 'pw-root-1' },
    {
      id: 'u-alice',
      username: 'alice',
      isAdmin: false,
      password: 'pw-alice-1',
      scopes: [VIEW_CAMS],
    },
  ]
  const h = sessionHarness(users)
  const world = makeInMemoryRecords('core-auth')
  await world.records.declare(coreAuthRecordKinds)
  const kind = world.records.kind(coreAuthRecordKinds['credential-tokens'])
  const tokens = new CredentialTokenService(h.auth)
  tokens.bindKind(() => kind)

  const factorWrites: string[] = []
  Object.assign(h.userManagement, {
    setupTotp: async () => {
      factorWrites.push('setupTotp')
      return { secret: 's', otpauthUrl: 'otpauth://x' }
    },
    disableTotp: async () => {
      factorWrites.push('disableTotp')
      return { success: true as const }
    },
    confirmTotp: async () => {
      factorWrites.push('confirmTotp')
      return { success: true as const }
    },
    unlinkExternalIdentity: async () => ({ success: true }),
  })
  const passkeys = {
    beginRegistration: async () => {
      factorWrites.push('beginRegistration')
      return { optionsJSON: {} }
    },
    finishRegistration: async () => {
      factorWrites.push('finishRegistration')
      return { success: true as const, credentialId: 'pk-1' }
    },
    removePasskey: async () => {
      factorWrites.push('removePasskey')
      return { success: true as const }
    },
    beginAuthentication: async () => ({ optionsJSON: {} }),
    listPasskeys: async () => [],
    getSecondFactorPreference: async () => ({ enabled: false }),
    setSecondFactorPreference: async () => {
      factorWrites.push('setSecondFactorPreference')
      return { success: true as const }
    },
  }
  const registry = {
    ...h.registry,
    getCollection: (name: string) => (name === 'user-passkeys' ? [passkeys] : []),
  }

  const lines: LogLine[] = []
  const browserHandoffs = new HandoffCodeService()
  const completions = new NativeLinkCompletions()
  const tickets = createSocketTicketStore()
  const enrollProofs = new DeviceEnrollProofs()
  const router = createAuthRouter(
    h.auth,
    registry as never,
    null,
    new HandoffCodeService(),
    new ExternalLinkIntents(),
    { completions, browserHandoffs, link: async () => 'linked' },
    {
      sessions: h.backing,
      limiters: createAuthLimiters(),
      credentialTokens: tokens,
      logger: recordingLogger(lines),
      socketTickets: tickets,
      enrollProofs,
      resolveOrigin: async () => 'https://hub.example',
      dataPlaneRegistry: {
        match: () =>
          ({ endpoint: { prefix: ROUTE.prefix, access: 'public', websocket: true } }) as never,
      },
    },
  )
  const anonymous = router.createCaller({ user: null })
  /** An anonymous client with an address, and the session cookie it was given, if any. */
  const browser = (cookie?: string) =>
    router.createCaller({
      user: null,
      req: {
        headers: {
          'x-dominevo-exchange': '1',
          ...(cookie !== undefined ? { cookie: `dominevo_session=${cookie}` } : {}),
        },
        socket: { remoteAddress: '192.0.2.20' },
      } as never,
    })

  /** The caller a bearer becomes, through the hub's own verifier. */
  const callerFor = async (bearer: string) => {
    const { user } = await createTrpcContext(
      {
        headers: { authorization: `Bearer ${bearer}` },
        url: '/trpc/auth.me',
        socket: { remoteAddress: '192.0.2.20' },
      } as never,
      h.auth,
      h.addonRegistry as never,
      null,
      tokens,
    )
    if (user === null) throw new Error('the bearer authenticated nobody')
    return router.createCaller({ user })
  }
  /** The claims `oauth-grants.ts` signs for a linked app: never admin, whoever linked it. */
  const linkToken = (userId: string, username: string): string =>
    h.auth.signSsoBridgeToken({
      provider: 'oauth-access',
      userId,
      username,
      isAdmin: false,
      scopes: [VIEW_CAMS],
      sessionId: `oa-${userId}`,
    })
  /** A minted token of the administrator holding `'*'`: the widest bearer there is. */
  const adminToken = async (): Promise<string> =>
    (
      await tokens.mint({
        subjectId: 'u-root',
        createdBy: 'u-root',
        label: 'ops script',
        scopes: [ADMIN_SCOPE],
        expiresAt: Date.now() + DAY * 1000,
      })
    ).token
  /** The credential a phone's extensions hold, bound to the administrator's own device. */
  const deviceToken = async (): Promise<string> =>
    (
      await tokens.mint({
        subjectId: 'u-root',
        createdBy: 'u-root',
        label: 'phone extension',
        scopes: [{ type: 'device-extension' }],
        expiresAt: Date.now() + DAY * 1000,
        deviceBinding: 5,
      })
    ).token
  const signIn = async (username: string, password: string) =>
    (await anonymous.login({ username, password })).token
  const verifier = hubCredentialVerifier({
    authService: h.auth,
    addonRegistry: h.addonRegistry,
    tokenRows: tokens,
  })
  return {
    ...h,
    adminToken,
    anonymous,
    browser,
    browserHandoffs,
    callerFor,
    deviceToken,
    enrollProofs,
    factorWrites,
    lines,
    linkToken,
    router,
    signIn,
    tickets,
    verifier,
  }
}

const LINKED = [
  { who: 'an administrator', id: 'u-root', username: 'root', password: 'pw-root-1' },
  { who: 'a person', id: 'u-alice', username: 'alice', password: 'pw-alice-1' },
] as const

type Harness = Awaited<ReturnType<typeof setup>>
type Caller = Awaited<ReturnType<Harness['callerFor']>>

describe.each(LINKED)('the account link of $who is not a login session', (person) => {
  it('SECURITY: a new-session handoff code with its own PKCE pair yields no session', async () => {
    const h = await setup()
    const link = await h.callerFor(h.linkToken(person.id, person.username))
    const attack = await outcomeOf(async () => {
      const { code } = await link.createHandoffCode({
        purpose: 'new-session',
        codeChallenge: pkceChallenge(VERIFIER),
        state: STATE,
      })
      const session = await h.anonymous.redeemHandoffCode({
        code,
        codeVerifier: VERIFIER,
        state: STATE,
        refreshable: true,
      })
      return session.user
    })
    expect(attack).toEqual({ refused: 'FORBIDDEN' })
  })

  it('SECURITY: a renew code is refused at the mint', async () => {
    const h = await setup()
    const link = await h.callerFor(h.linkToken(person.id, person.username))
    expect(await outcomeOf(() => link.createHandoffCode())).toEqual({ refused: 'FORBIDDEN' })
  })

  it('SECURITY: a step-up code is refused even with a valid re-authentication proof', async () => {
    const h = await setup()
    const link = await h.callerFor(h.linkToken(person.id, person.username))
    const reauthToken = h.auth.signReauthToken({ userId: person.id, method: 'password' })
    const attack = await outcomeOf(() =>
      link.createHandoffCode({
        purpose: 'step-up',
        codeChallenge: pkceChallenge(VERIFIER),
        state: STATE,
        reauthToken,
      }),
    )
    expect(attack).toEqual({ refused: 'FORBIDDEN' })
  })

  it('SECURITY: a browser handoff yields no code', async () => {
    const h = await setup()
    const link = await h.callerFor(h.linkToken(person.id, person.username))
    const attack = await outcomeOf(async () => {
      const { path } = await link.createBrowserHandoff({ destination: 'admin' })
      const code = new URL(path, 'https://hub.example').searchParams.get('code') ?? ''
      return h.browserHandoffs.redeem(code)?.userId
    })
    expect(attack).toEqual({ refused: 'FORBIDDEN' })
  })

  it('SECURITY: approving a terminal sign-in yields no session', async () => {
    const h = await setup()
    const link = await h.callerFor(h.linkToken(person.id, person.username))
    const begun = await h.anonymous.cliLoginBegin()
    const reauthToken = h.auth.signReauthToken({ userId: person.id, method: 'password' })
    const attack = await outcomeOf(async () => {
      await link.cliLoginApprove({ userCode: begun.userCode, reauthToken })
      return (await h.anonymous.cliLoginPoll({ deviceSecret: begun.deviceSecret })).session?.user
    })
    expect(attack).toEqual({ refused: 'FORBIDDEN' })
  })
})

/** Every other gate a login session passes and a link must not. */
interface GatedCall {
  readonly method: string
  readonly run: (caller: Caller, h: Harness) => Promise<unknown>
}

const proofOf = (h: Harness): string =>
  h.auth.signReauthToken({ userId: 'u-root', method: 'password' })

const GATED: readonly GatedCall[] = [
  { method: 'reauthenticate', run: (c) => c.reauthenticate({ password: 'pw-root-1' }) },
  { method: 'reauthBeginPasskey', run: (c) => c.reauthBeginPasskey() },
  {
    method: 'deviceEnrollProofFromReauth',
    run: (c, h) => c.deviceEnrollProofFromReauth({ reauthToken: proofOf(h) }),
  },
  {
    method: 'deviceEnrollProofFromHandoff',
    run: (c) => c.deviceEnrollProofFromHandoff({ code: 'x' }),
  },
  {
    method: 'enrollSelf',
    run: (c) =>
      c.enrollSelf({
        proof: 'x',
        publicKeySpki: PUBLIC_KEY,
        deviceName: 'phone',
        platform: 'ios',
      }),
  },
  { method: 'listOwnDeviceCredentials', run: (c) => c.listOwnDeviceCredentials() },
  { method: 'revokeOwnDeviceCredential', run: (c) => c.revokeOwnDeviceCredential({ id: 'x' }) },
  { method: 'listOwnSessions', run: (c) => c.listOwnSessions() },
  { method: 'revokeOwnSession', run: (c) => c.revokeOwnSession({ id: 'x' }) },
  { method: 'logout', run: (c) => c.logout({ everywhere: true }) },
  { method: 'cliLoginDescribe', run: (c) => c.cliLoginDescribe({ userCode: 'BCDF-GHJK' }) },
  { method: 'cliLoginDeny', run: (c) => c.cliLoginDeny({ requestId: 'x' }) },
  { method: 'cliLoginPending', run: (c) => c.cliLoginPending() },
  {
    method: 'beginExternalLink',
    run: (c, h) => c.beginExternalLink({ provider: 'x', reauthToken: proofOf(h) }),
  },
  { method: 'completeExternalLink', run: (c) => c.completeExternalLink({ code: 'x' }) },
  {
    method: 'unlinkOwnExternalIdentity',
    run: (c) => c.unlinkOwnExternalIdentity({ provider: 'x', subject: 'y' }),
  },
  { method: 'beginOwnPasskeyRegistration', run: (c) => c.beginOwnPasskeyRegistration() },
  {
    method: 'finishOwnPasskeyRegistration',
    run: (c) => c.finishOwnPasskeyRegistration({ response: {}, label: 'mine' }),
  },
  { method: 'setupOwnTotp', run: (c) => c.setupOwnTotp() },
  { method: 'confirmOwnTotp', run: (c) => c.confirmOwnTotp({ code: '123456' }) },
  {
    method: 'disableOwnTotp',
    run: (c, h) => c.disableOwnTotp({ reauthToken: proofOf(h) }),
  },
  {
    method: 'removeOwnPasskey',
    run: (c, h) => c.removeOwnPasskey({ credentialId: 'pk-1', reauthToken: proofOf(h) }),
  },
  {
    method: 'changeOwnPassword',
    run: (c) => c.changeOwnPassword({ currentPassword: 'pw-root-1', newPassword: 'pw-root-2' }),
  },
  {
    method: 'setOwnPasskeySecondFactorPreference',
    run: (c) => c.setOwnPasskeySecondFactorPreference({ enabled: false }),
  },
]

describe('every proof, factor and session-management call needs a login session', () => {
  it.each(GATED)('SECURITY: $method refuses an administrator’s link, and says so', async (call) => {
    const h = await setup()
    const token = h.linkToken('u-root', 'root')
    const link = await h.callerFor(token)
    await expect(call.run(link, h)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { i18nCode: 'auth.session-required' },
    })
    expect(h.factorWrites).toEqual([])
    const line = h.lines.find((l) => l.options?.meta?.['reason'] === 'not-a-login-session')
    expect(line?.options).toMatchObject({
      tags: { userId: 'u-root' },
      meta: { credential: 'integration' },
    })
    expect(JSON.stringify(h.lines)).not.toContain(token)
  })

  it.each(GATED)('$method lets a real login session past the gate', async (call) => {
    const h = await setup()
    const session = await h.callerFor(await h.signIn('root', 'pw-root-1'))
    await call.run(session, h).catch(() => undefined)
    expect(h.lines.filter((l) => l.options?.meta?.['reason'] === 'not-a-login-session')).toEqual([])
  })
})

/** The bearers that are no login session although they act for the administrator. */
const MINTED = [
  { bearer: "a '*' token", open: (h: Harness) => h.adminToken() },
  { bearer: 'a device credential', open: (h: Harness) => h.deviceToken() },
] as const

describe.each(MINTED)('$bearer is not a login session either', ({ open }) => {
  it.each(GATED)('SECURITY: $method refuses it, and says so', async (call) => {
    const h = await setup()
    const token = await open(h)
    const caller = await h.callerFor(token)
    await expect(call.run(caller, h)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { i18nCode: 'auth.session-required' },
    })
    expect(h.factorWrites).toEqual([])
    const line = h.lines.find((l) => l.options?.meta?.['reason'] === 'not-a-login-session')
    expect(line?.options).toMatchObject({
      tags: { userId: 'u-root' },
      meta: { credential: 'token' },
    })
    expect(JSON.stringify(h.lines)).not.toContain(token)
  })

  it('SECURITY: it mints no hand-off code', async () => {
    const h = await setup()
    const caller = await h.callerFor(await open(h))
    expect(await outcomeOf(() => caller.createHandoffCode())).toEqual({ refused: 'FORBIDDEN' })
    expect(await outcomeOf(() => caller.createBrowserHandoff())).toEqual({ refused: 'FORBIDDEN' })
  })
})

describe('what leads to a session leaves an audit row (planning#1625)', () => {
  it('a minted and a redeemed hand-off code, and an enrolled passkey: ids only', async () => {
    const h = await setup()
    const token = await h.signIn('root', 'pw-root-1')
    const session = await h.callerFor(token)
    const { code } = await session.createHandoffCode({
      purpose: 'new-session',
      codeChallenge: pkceChallenge(VERIFIER),
      state: STATE,
    })
    const client = { headers: { 'user-agent': 'viewer/1.0' }, socket: {} }
    const redeemer = h.router.createCaller({ user: null, req: client as never })
    const opened = await redeemer.redeemHandoffCode({
      code,
      codeVerifier: VERIFIER,
      state: STATE,
    })
    await session.finishOwnPasskeyRegistration({ response: {}, label: 'mine' })

    const rows = await h.auditLog.list({ userId: 'u-root' })
    const byAction = new Map(rows.map((row) => [row.action, row]))
    const minted = byAction.get('handoff-code-minted')
    expect(minted?.detail).toEqual({ purpose: 'new-session' })
    expect(byAction.get('handoff-code-redeemed')).toMatchObject({
      credentialId: minted?.credentialId,
      detail: {
        purpose: 'new-session',
        client: 'viewer/1.0',
        openedSessionId: opened.sessionId,
      },
    })
    expect(minted?.credentialId).toBeDefined()
    expect(opened.sessionId).toBeDefined()
    expect(opened.sessionId).not.toBe(minted?.credentialId)
    expect(byAction.get('passkey-enrolled')).toMatchObject({ credentialId: 'pk-1' })
    for (const secret of [code, VERIFIER, STATE, token]) {
      expect(JSON.stringify(rows)).not.toContain(secret)
    }
  })

  it('a renew code opens no session: its row names only the one it continued', async () => {
    const h = await setup()
    const session = await h.callerFor(await h.signIn('root', 'pw-root-1'))
    const { code } = await session.createHandoffCode({
      purpose: 'renew',
      codeChallenge: pkceChallenge(VERIFIER),
      state: STATE,
    })
    await h.anonymous.redeemHandoffCode({ code, codeVerifier: VERIFIER, state: STATE })
    const row = (await h.auditLog.list({ userId: 'u-root' })).find(
      (entry) => entry.action === 'handoff-code-redeemed',
    )
    expect(row?.credentialId).toBeDefined()
    expect(row?.detail).toEqual({ purpose: 'renew' })
  })

  it('a code opened in a browser is audited when it is minted', async () => {
    const h = await setup()
    const session = await h.callerFor(await h.signIn('root', 'pw-root-1'))
    await session.createBrowserHandoff({ destination: 'admin' })
    const actions = (await h.auditLog.list({ userId: 'u-root' })).map((row) => row.action)
    expect(actions).toContain('handoff-code-minted')
  })

  it('a refused redeem leaves no redeemed row', async () => {
    const h = await setup()
    const session = await h.callerFor(await h.signIn('root', 'pw-root-1'))
    const { code } = await session.createHandoffCode({
      purpose: 'step-up',
      codeChallenge: pkceChallenge(VERIFIER),
      state: STATE,
    })
    const redeem = { code, codeVerifier: VERIFIER, state: STATE }
    expect(await outcomeOf(() => h.anonymous.redeemHandoffCode(redeem))).toEqual({
      refused: 'UNAUTHORIZED',
    })
    const actions = (await h.auditLog.list({ userId: 'u-root' })).map((row) => row.action)
    expect(actions).not.toContain('handoff-code-redeemed')
  })
})

/** Every way a client comes to hold a session token, `sid`-less ones of older hubs included. */
interface SessionSource {
  readonly how: string
  readonly open: (h: Harness) => Promise<string>
}

const redeemedToken = async (h: Harness): Promise<string> => {
  const parent = await h.callerFor(await h.signIn('root', 'pw-root-1'))
  const { code } = await parent.createHandoffCode({
    purpose: 'new-session',
    codeChallenge: pkceChallenge(VERIFIER),
    state: STATE,
  })
  return (await h.anonymous.redeemHandoffCode({ code, codeVerifier: VERIFIER, state: STATE })).token
}

const certificateToken = async (h: Harness): Promise<string> => {
  const device = await newTestDevice()
  const { code } = h.devices.startEnrollment({
    userId: 'u-root',
    deviceName: 'phone',
    createdBy: 'admin',
  })
  const enrolled = await h.browser().completeEnrollment({
    code,
    publicKeySpki: device.spki,
    platform: 'ios',
  })
  if (!enrolled.ok) throw new Error(enrolled.reason)
  const challenge = await h.browser().getDeviceChallenge()
  if (!challenge.ok) throw new Error(challenge.reason)
  const signature = await device.sign(
    buildDeviceSignatureMessage({
      purpose: 'login',
      origin: challenge.origin,
      nonce: challenge.nonce,
    }),
  )
  const session = await h.browser().loginWithDeviceCertificate({
    certPem: enrolled.certPem,
    nonce: challenge.nonce,
    signature,
  })
  if (!session.ok) throw new Error(session.reason)
  return session.token
}

const SESSIONS: readonly SessionSource[] = [
  { how: 'a password sign-in', open: (h) => h.signIn('root', 'pw-root-1') },
  {
    how: 'an older hub, with no sid',
    open: async (h) =>
      h.auth.signToken({
        userId: 'u-root',
        username: 'root',
        isAdmin: true,
        allowedProviders: '*',
        allowedDevices: {},
      }),
  },
  { how: 'a device certificate', open: certificateToken },
  { how: 'a redeemed handoff code', open: redeemedToken },
  {
    how: 'the cookie exchange',
    open: async (h) => {
      const cookie = await h.signIn('root', 'pw-root-1')
      return (await h.browser(cookie).exchangeSession()).token
    },
  },
  {
    how: 'a refresh',
    open: async (h) => {
      const first = await h.anonymous.login({
        username: 'root',
        password: 'pw-root-1',
        refreshable: true,
      })
      const refreshToken = first.refreshToken ?? ''
      return (await h.anonymous.refreshSession({ refreshToken })).token
    },
  },
]

describe.each(SESSIONS)('a session opened by $how is a login session', ({ open }) => {
  it('mints a new-session code that redeems, and a plain renew code', async () => {
    const h = await setup()
    const session = await h.callerFor(await open(h))
    const { code } = await session.createHandoffCode({
      purpose: 'new-session',
      codeChallenge: pkceChallenge(VERIFIER),
      state: STATE,
    })
    const opened = await h.anonymous.redeemHandoffCode({
      code,
      codeVerifier: VERIFIER,
      state: STATE,
    })
    expect(opened.user).toEqual({ id: 'u-root', username: 'root', isAdmin: true })
    expect((await session.createHandoffCode()).code).toMatch(/^chc_/)
  })

  it('opens a browser handoff, exchanges its cookie and enrolls its device', async () => {
    const h = await setup()
    const token = await open(h)
    const session = await h.callerFor(token)
    expect((await session.createBrowserHandoff()).path).toContain('code=')
    expect((await h.browser(token).exchangeSession()).user.id).toBe('u-root')
    const device = await newTestDevice()
    const enrolled = await session.enrollSelf({
      proof: h.enrollProofs.mint('u-root').proof,
      publicKeySpki: device.spki,
      deviceName: 'phone',
      platform: 'ios',
    })
    expect(enrolled).toMatchObject({ ok: true })
  })

  it('stays a session through a socket ticket', async () => {
    const h = await setup()
    const session = await h.callerFor(await open(h))
    const redeemed = h.tickets.redeem((await session.mintSocketTicket(ROUTE)).ticket, ROUTE)
    if (!redeemed.ok) throw new Error(redeemed.reason)
    expect(redeemed.principal).toMatchObject({ interactive: true, isAdmin: true })
  })
})

describe('what a link keeps, and what it stays', () => {
  it('a link still mints, lists, extends and revokes a lone share view (D895)', async () => {
    const h = await setup()
    const link = await h.callerFor(h.linkToken('u-alice', 'alice'))
    const { record } = await link.mintToken({
      scopes: [{ type: 'share-view', grant: { kind: 'grid-view', deviceIds: [5] } }],
      expiresIn: DAY,
      label: 'card',
    })
    expect((await link.listTokens({ label: 'card' })).map((t) => t.id)).toEqual([record.id])
    expect((await link.extendToken({ id: record.id, expiresIn: 2 * DAY })).id).toBe(record.id)
    expect(await link.revokeToken({ id: record.id })).toEqual({ success: true })
  })

  it('SECURITY: a socket ticket minted by a link comes out as the link, not as a session', async () => {
    const h = await setup()
    const link = await h.callerFor(h.linkToken('u-root', 'root'))
    const { ticket } = await link.mintSocketTicket(ROUTE)
    const redeemed = h.tickets.redeem(ticket, ROUTE)
    if (!redeemed.ok) throw new Error(redeemed.reason)
    expect(redeemed.principal).toMatchObject({
      interactive: false,
      isAdmin: false,
      auditTag: 'integration',
      scopes: [VIEW_CAMS],
    })
  })

  it('SECURITY: a link is no session cookie: not for the exchange, not for the cookie routes', async () => {
    const h = await setup()
    const token = h.linkToken('u-root', 'root')
    expect(await outcomeOf(() => h.browser(token).exchangeSession())).toEqual({
      refused: 'UNAUTHORIZED',
    })
    // The question `/api/auth/session` and `/api/embed-auth` ask.
    expect(await verifyPersonSession(h.verifier, token)).toBeNull()
  })
})
