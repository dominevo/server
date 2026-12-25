/**
 * The live-view token a notification exchange hands a phone (`live/<dlv>` -> `token`) against the
 * REAL gate of the `live-hls` session plane (planning#1359): the real signer, the real hub
 * credential verifier, `authorizeAddonBearer` on the plane's own serve options
 * (`LIVE_HLS_SESSION_PLANE`, the constant the broker serves with) and the per-request live-media
 * device gate. No fake verifier.
 *
 * The token is stateless (planning#1439): bound to ONE camera, ten minutes, the recipient as
 * subject. There is no rule in it and no row to revoke; what ends it is its expiry and its subject
 * (disabled, deleted, or narrowed off the camera), read on every request.
 *
 * Disarm: drop `share` from `LIVE_HLS_SESSION_PLANE` and the own-camera row fails (403 "Share
 * token not accepted here"); make `gateLiveMediaPlane` pass everything and the other-camera row
 * fails.
 */
import { LIVE_HLS_SESSION_PLANE, liveHlsSessionPath, type UserScope } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { staticJwtSigningKey } from '@dominevo/server/system'
import { makeInMemoryRecords, type IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { bindHubCredentialStores, hubCredentialVerifier } from '../../api/trpc/trpc.context.js'
import type { AddonRegistryService } from '../../core/addon/addon-registry.service.js'
import { AuthService } from '../../core/auth/auth.service.js'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import { coreAuthRecordKinds } from '../../core/auth/record-kinds.js'
import {
  authorizeAddonBearer,
  gateLiveMediaPlane,
  liveMediaDeviceIdOf,
  type AddonRouteTarget,
} from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import { createLiveViewLinkProvider } from '../live-view-link.js'

const NOW = Date.now()
const CAM = 12
const OTHER = 13

const SEES_12: UserScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [CAM] },
  access: ['view', 'create'],
}
const SEES_13_ONLY: UserScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [OTHER] },
  access: ['view', 'create'],
}

interface DirectoryUser {
  readonly id: string
  readonly isAdmin: boolean
  readonly disabled?: boolean
  readonly scopes: UserScope[]
}

const silent: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
  withTags: () => silent,
}

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => (id === CAM || id === OTHER ? 'camera' : null),
  getLocation: () => null,
}

function tierOf(access: typeof LIVE_HLS_SESSION_PLANE.access): AddonRouteTarget['access'] {
  if (access === 'public') throw new Error('the session plane is gated, never public')
  return access
}

const PLANE: AddonRouteTarget = {
  addonId: 'stream-broker',
  method: 'POST',
  access: tierOf(LIVE_HLS_SESSION_PLANE.access),
  share: LIVE_HLS_SESSION_PLANE.share ?? [],
  ...(LIVE_HLS_SESSION_PLANE.deviceExtension === true ? { deviceExtension: true } : {}),
}

async function world(users: DirectoryUser[]) {
  const auth = new AuthService(
    { get: () => undefined, update: () => undefined } as never,
    undefined,
    staticJwtSigningKey('live-hls-token-gate-secret'),
  )
  const records = makeInMemoryRecords('core-auth')
  await records.records.declare(coreAuthRecordKinds)
  const tokens = new CredentialTokenService(auth)
  tokens.bindKind(() => records.records.kind(coreAuthRecordKinds['credential-tokens']))
  bindHubCredentialStores({ tokenRows: tokens })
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
      getSingleton: (name: string) =>
        name === 'user-management' ? { listUsers: async () => users } : undefined,
    }),
  } as unknown as AddonRegistryService
  const provider = createLiveViewLinkProvider({
    signer: auth,
    liveUser: async (id) => users.some((u) => u.id === id && u.disabled !== true),
    cameraHasTwoWayAudio: async () => false,
    subjectMayTalk: async () => false,
    now: () => NOW,
    logger: silent,
  })
  const verifier = hubCredentialVerifier({
    authService: auth,
    addonRegistry: registry,
    logger: null,
  })
  const mint = async (deviceId: number, sub: string): Promise<string> => {
    const out = await provider.mint({ cameraDeviceId: deviceId, subjectUserId: sub, talk: false })
    if (out.status !== 'ok') throw new Error(`mint refused: ${out.reason}`)
    return out.token
  }
  /** What the hub does for a request to the session plane: the tier check, then the device gate. */
  const request = async (bearer: string, deviceId: number) => {
    const auth1 = await authorizeAddonBearer({
      bearer,
      verifier,
      target: PLANE,
      logger: { warn: () => undefined },
    })
    if (!auth1.ok) return { status: auth1.status, reason: auth1.reason }
    const gate = gateLiveMediaPlane({
      deviceGate: LIVE_HLS_SESSION_PLANE.deviceGate,
      principal: auth1.principal,
      rest: liveHlsSessionPath(deviceId).replace('/addon/stream-broker/live-hls', ''),
      lookup,
      limiter: createRateLimiter({ windowMs: 60_000, max: 100 }),
      logger: { warn: () => undefined },
      addonId: 'stream-broker',
    })
    return gate !== null && !gate.ok ? { status: gate.status } : { status: 200 }
  }
  return { auth, mint, request }
}

afterEach(() => bindHubCredentialStores({ tokenRows: null }))

const ALICE: DirectoryUser = { id: 'u-alice', isAdmin: false, scopes: [SEES_12] }

describe('the notification live-view token at the live-hls session gate', () => {
  it('the path the exchange hands out names the device the gate reads', () => {
    expect(liveMediaDeviceIdOf(`/${CAM}/session`)).toBe(CAM)
  })

  it('accepts the token on the camera it was minted for', async () => {
    const w = await world([ALICE])
    expect((await w.request(await w.mint(CAM, 'u-alice'), CAM)).status).toBe(200)
  })

  it('SECURITY: refuses it on another camera, as an unknown camera is refused', async () => {
    const w = await world([ALICE])
    expect((await w.request(await w.mint(CAM, 'u-alice'), OTHER)).status).toBe(404)
  })

  it('SECURITY: refuses an expired token', async () => {
    const w = await world([ALICE])
    const expired = w.auth.signLiveViewToken(
      { kind: 'live-view', sub: 'u-alice', jti: 'expired-expired-1', deviceId: CAM, talk: false },
      -10,
    )
    expect((await w.request(expired, CAM)).status).toBe(401)
  })

  it('SECURITY: refuses it once its subject lost the camera or was disabled', async () => {
    // The verifier memoises the directory per user id for a short window: a world per case, a user per world.
    const claims = (sub: string) =>
      ({
        kind: 'live-view',
        sub,
        jti: `jti-${sub}-0000000000`,
        deviceId: CAM,
        talk: false,
      }) as const
    const narrowed = await world([{ id: 'u-bob', isAdmin: false, scopes: [SEES_13_ONLY] }])
    expect(
      (await narrowed.request(narrowed.auth.signLiveViewToken(claims('u-bob'), 600), CAM)).status,
    ).toBe(401)
    const disabled = await world([{ ...ALICE, id: 'u-carol', disabled: true }])
    expect(
      (await disabled.request(disabled.auth.signLiveViewToken(claims('u-carol'), 600), CAM)).status,
    ).toBe(401)
  })
})
