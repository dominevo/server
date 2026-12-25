/**
 * The system-side mint of a live-view token (planning#971 slice B, stateless since #1439).
 *
 * The token is a signed claim set from the REAL `AuthService` signing key, verified by the REAL
 * hub credential verifier: what is asserted is what the verifier makes of the bearer, not a
 * fake's echo. No credential-token row is ever written.
 *
 * Disarm: let the claims carry `talk: true` unconditionally, drop the liveUser check, skip the
 * expiry on the signed token, or widen the grant past `deviceIds: [camera]`, and the matching
 * case below fails.
 */
import { staticJwtSigningKey, checkShareViewAccess } from '@dominevo/server/system'
import {
  makeInMemoryRecords,
  shareViewGrantOf,
  type IScopedLogger,
  type UserScope,
} from '@dominevo/types'
import jwt from 'jsonwebtoken'
import { afterEach, describe, expect, it } from 'vitest'
import { bindHubCredentialStores, hubCredentialVerifier } from '../../api/trpc/trpc.context.js'
import type { AddonRegistryService } from '../../core/addon/addon-registry.service.js'
import { AuthService } from '../../core/auth/auth.service.js'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import { coreAuthRecordKinds } from '../../core/auth/record-kinds.js'
import { LIVE_VIEW_TOKEN_TTL_SEC, createLiveViewLinkProvider } from '../live-view-link.js'

const NOW = Date.now()

interface TalkWorld {
  readonly twoWay?: boolean
  readonly mayTalk?: boolean
}

interface LogLine {
  readonly message: string
  readonly tags: unknown
}

interface DirectoryUser {
  readonly id: string
  isAdmin: boolean
  disabled?: boolean
  scopes: UserScope[]
}

const SEES_12: UserScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [12] },
  access: ['view', 'create'],
}
const SEES_13_ONLY: UserScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [13] },
  access: ['view'],
}

async function setup(users: DirectoryUser[], talk: TalkWorld = {}, now: () => number = () => NOW) {
  const logs: LogLine[] = []
  const record = (message: string, ctx?: { tags?: unknown }): void => {
    logs.push({ message, tags: ctx?.tags })
  }
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: record,
    warn: record,
    error: record,
    child: () => logger,
    withTags: () => logger,
  }
  const auth = new AuthService(
    { get: () => undefined, update: () => undefined } as never,
    undefined,
    staticJwtSigningKey('live-view-link-spec-secret'),
  )
  const world = makeInMemoryRecords('core-auth')
  await world.records.declare(coreAuthRecordKinds)
  const kind = world.records.kind(coreAuthRecordKinds['credential-tokens'])
  const tokens = new CredentialTokenService(auth)
  tokens.bindKind(() => kind)
  bindHubCredentialStores({ tokenRows: tokens })
  const userManagement = { listUsers: async () => users }
  const registry = {
    getPersistedAncestors: () => [],
    getPersistedType: () => null,
    getPersistedLocation: () => null,
    getPersistedAreaId: () => null,
    getPersistedAreas: () => [],
    getPersistedOwner: () => null,
    getPersistedGrantees: () => [],
    isPersistedDeviceAbsent: () => false,
    getPersistedDeviceList: () => [],
    getCapabilityRegistry: () => ({
      getSingleton: (name: string) => (name === 'user-management' ? userManagement : undefined),
    }),
  } as unknown as AddonRegistryService
  const provider = createLiveViewLinkProvider({
    signer: auth,
    liveUser: async (id) => users.some((u) => u.id === id && u.disabled !== true),
    cameraHasTwoWayAudio: async () => talk.twoWay === true,
    subjectMayTalk: async () => talk.mayTalk === true,
    now,
    logger,
  })
  const verify = (bearer: string) =>
    hubCredentialVerifier({ authService: auth, addonRegistry: registry, logger: null }).verify(
      bearer,
      {},
    )
  return { auth, tokens, provider, logs, verify }
}

afterEach(() => bindHubCredentialStores({ tokenRows: null }))

const ALICE: DirectoryUser = { id: 'u-alice', isAdmin: false, scopes: [SEES_12] }

async function tokenOf(
  provider: Awaited<ReturnType<typeof setup>>['provider'],
  talk = false,
): Promise<string> {
  const out = await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk })
  if (out.status !== 'ok') throw new Error(`mint refused: ${out.reason}`)
  return out.token
}

describe('live-view-link.mint', () => {
  it('signs a ten-minute token, and writes no credential-token row', async () => {
    const { provider, tokens } = await setup([ALICE])
    const out = await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: false })
    expect(out.status).toBe('ok')
    if (out.status !== 'ok') return
    expect(out.expiresAt).toBe(NOW + LIVE_VIEW_TOKEN_TTL_SEC * 1000)
    expect(out.talk).toBe(false)
    expect(await tokens.list()).toHaveLength(0)
    const decoded = jwt.decode(out.token)
    expect(typeof decoded === 'object' && decoded !== null && decoded.deviceId).toBe(12)
  })

  it('verifies to a principal cut to ONE camera: the live perimeter plus the ladder, no talk', async () => {
    const { provider, verify } = await setup([ALICE])
    const principal = await verify(await tokenOf(provider))
    expect(principal?.subjectId).toBe('u-alice')
    expect(principal?.isAdmin).toBe(false)
    expect(principal?.liveViewTokenId).toBeDefined()
    const grant = shareViewGrantOf(principal?.scopes ?? [])
    expect(grant).toEqual({ kind: 'grid-view', deviceIds: [12], adaptive: true })
    if (grant === null) throw new Error('no grant')
    expect(checkShareViewAccess(grant, 'webrtcSession.createSession', { deviceId: 12 }).ok).toBe(
      true,
    )
    expect(checkShareViewAccess(grant, 'webrtcSession.createSession', { deviceId: 13 }).ok).toBe(
      false,
    )
    expect(
      checkShareViewAccess(grant, 'webrtcSession.applyDownlinkProbe', { deviceId: 12 }).ok,
    ).toBe(true)
    expect(
      checkShareViewAccess(grant, 'webrtcSession.applyDownlinkProbe', { deviceId: 13 }).ok,
    ).toBe(false)
    // One sample per device, no session: a token holder would move every viewer's ladder.
    expect(
      checkShareViewAccess(grant, 'networkQuality.reportClientStats', { deviceId: 12 }).ok,
    ).toBe(false)
    expect(checkShareViewAccess(grant, 'webrtcSession.getSessionDebug', { deviceId: 12 }).ok).toBe(
      false,
    )
    expect(checkShareViewAccess(grant, 'intercom.startSession', { deviceId: 12 }).ok).toBe(false)
  })

  it('SECURITY: the verified live token works on its own camera, and nowhere else or beyond its methods', async () => {
    const { provider, verify } = await setup([ALICE])
    const principal = await verify(await tokenOf(provider))
    const grant = shareViewGrantOf(principal?.scopes ?? [])
    if (grant === null) throw new Error('no grant')
    const allowed = (path: string, deviceId: number): boolean =>
      checkShareViewAccess(grant, path, { deviceId }).ok
    expect(allowed('webrtcSession.createSession', 12)).toBe(true)
    expect(allowed('webrtcSession.createSession', 13)).toBe(false)
    expect(allowed('cameraControls.run', 12)).toBe(false)
    expect(allowed('cameraControls.list', 12)).toBe(false)
    expect(allowed('deviceTiles.run', 12)).toBe(false)
    expect(allowed('networkQuality.reportClientStats', 12)).toBe(false)
  })

  it('SECURITY: a forged signature does not verify', async () => {
    const { provider, verify } = await setup([ALICE])
    const token = await tokenOf(provider)
    const [head, body] = token.split('.')
    expect(await verify(`${head}.${body}.AAAA`)).toBeNull()
    const forged = jwt.sign(
      { kind: 'live-view', sub: 'u-alice', jti: 'forged-forged-forged', deviceId: 13, talk: true },
      'another-secret',
      { audience: 'dominevo:live-view', expiresIn: 600 },
    )
    expect(await verify(forged)).toBeNull()
  })

  it('SECURITY: an expired token does not verify', async () => {
    const { auth, verify } = await setup([ALICE])
    const expired = auth.signLiveViewToken(
      { kind: 'live-view', sub: 'u-alice', jti: 'expired-expired-1', deviceId: 12, talk: false },
      -10,
    )
    expect(await verify(expired)).toBeNull()
  })

  it('SECURITY: the subject ending (disabled or deleted) ends the token', async () => {
    const alice: DirectoryUser = { ...ALICE }
    const { provider, verify } = await setup([alice])
    const token = await tokenOf(provider)
    expect(await verify(token)).not.toBeNull()
    alice.disabled = true
    // The verifier memoises the directory for a short window; a fresh world proves the rule.
    const gone = await setup([{ ...ALICE, disabled: true }])
    expect(await gone.verify(token)).toBeNull()
    const absent = await setup([])
    expect(await absent.verify(token)).toBeNull()
  })

  it('SECURITY: a non-admin who lost the camera loses the token; an admin is not narrowed', async () => {
    const bob = await setup([{ id: 'u-bob', isAdmin: false, scopes: [SEES_13_ONLY] }])
    const claims = (sub: string) =>
      ({ kind: 'live-view', sub, jti: `jti-${sub}-0000000000`, deviceId: 12, talk: false }) as const
    expect(await bob.verify(bob.auth.signLiveViewToken(claims('u-bob'), 600))).toBeNull()
    const root = await setup([{ id: 'u-root', isAdmin: true, scopes: [] }])
    expect(await root.verify(root.auth.signLiveViewToken(claims('u-root'), 600))).not.toBeNull()
  })

  it('is not a session: the session verifier refuses it', async () => {
    const { provider, auth } = await setup([ALICE])
    const token = await tokenOf(provider)
    expect(() => auth.verifyToken(token)).toThrow()
  })

  it('refuses an unknown or disabled subject', async () => {
    const { provider } = await setup([ALICE])
    expect(
      await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-gone', talk: true }),
    ).toEqual({ status: 'refused', reason: 'no-access' })
  })

  it('answers mint-failed when the signer throws', async () => {
    const broken = createLiveViewLinkProvider({
      signer: {
        signLiveViewToken: () => {
          throw new Error('keychain down')
        },
      },
      liveUser: async () => true,
      cameraHasTwoWayAudio: async () => false,
      subjectMayTalk: async () => false,
      now: () => NOW,
    })
    expect(await broken.mint({ cameraDeviceId: 1, subjectUserId: 'u-alice', talk: false })).toEqual(
      { status: 'refused', reason: 'mint-failed' },
    )
  })
})

describe('live-view-link.mint talk-back (planning#1298)', () => {
  const grantFor = async (
    world: Awaited<ReturnType<typeof setup>>,
    asked: boolean,
  ): Promise<ReturnType<typeof shareViewGrantOf>> =>
    shareViewGrantOf((await world.verify(await tokenOf(world.provider, asked)))?.scopes ?? [])

  it('grants talk when the camera has two-way audio and the user may talk on it', async () => {
    const world = await setup([ALICE], { twoWay: true, mayTalk: true })
    const grant = await grantFor(world, true)
    expect(grant?.talk).toBe(true)
    if (grant === null) throw new Error('no grant')
    expect(checkShareViewAccess(grant, 'intercom.startSession', { deviceId: 12 }).ok).toBe(true)
    expect(checkShareViewAccess(grant, 'intercom.startSession', { deviceId: 13 }).ok).toBe(false)
    expect(
      world.logs.some(
        (l) => l.message.includes('talk granted') && JSON.stringify(l.tags) === '{"deviceId":12}',
      ),
    ).toBe(true)
  })

  it('withholds talk when the camera has no two-way audio, and still mints the view', async () => {
    const world = await setup([ALICE], { twoWay: false, mayTalk: true })
    const grant = await grantFor(world, true)
    expect(grant).not.toBeNull()
    expect(grant?.talk).toBeUndefined()
    expect(
      world.logs.some(
        (l) =>
          l.message.includes('no two-way audio') && JSON.stringify(l.tags) === '{"deviceId":12}',
      ),
    ).toBe(true)
  })

  it('withholds talk when the user may not talk on the camera, and still mints the view', async () => {
    const world = await setup([ALICE], { twoWay: true, mayTalk: false })
    const grant = await grantFor(world, true)
    expect(grant).not.toBeNull()
    expect(grant?.talk).toBeUndefined()
    expect(
      world.logs.some(
        (l) =>
          l.message.includes('not allowed to talk') && JSON.stringify(l.tags) === '{"deviceId":12}',
      ),
    ).toBe(true)
  })

  it('a caller that did not ask for talk never gets it, whatever the camera and the user allow', async () => {
    const world = await setup([ALICE], { twoWay: true, mayTalk: true })
    expect((await grantFor(world, false))?.talk).toBeUndefined()
  })

  it('a talk check that throws withholds talk, names the cause and still mints the view', async () => {
    const world = await setup([ALICE])
    const logs: string[] = []
    const record = (message: string): void => void logs.push(message)
    const logger: IScopedLogger = {
      debug: () => undefined,
      info: record,
      warn: record,
      error: record,
      child: () => logger,
      withTags: () => logger,
    }
    const provider = createLiveViewLinkProvider({
      signer: world.auth,
      liveUser: async () => true,
      cameraHasTwoWayAudio: async () => {
        throw new Error('device-manager is not available')
      },
      subjectMayTalk: async () => true,
      now: () => NOW,
      logger,
    })
    const token = await tokenOf(provider, true)
    expect(shareViewGrantOf((await world.verify(token))?.scopes ?? [])?.talk).toBeUndefined()
    expect(logs.some((m) => m.includes('could not be read'))).toBe(true)
  })

  it('the intercom refusal still refuses a token minted without talk', async () => {
    const world = await setup([ALICE], { twoWay: false, mayTalk: false })
    const grant = await grantFor(world, true)
    if (grant === null) throw new Error('no grant')
    const verdict = checkShareViewAccess(grant, 'intercom.startSession', { deviceId: 12 })
    expect(verdict.ok).toBe(false)
    expect(verdict.ok === false && verdict.reason).toContain('talk-back')
  })
})
