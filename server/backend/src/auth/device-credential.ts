/**
 * The device credential of a phone's native extensions (planning#1285, D895 extended).
 *
 * One token of the one format, minted for a personal device's OWNER and bound to that device
 * (`deviceBinding` on its row). It carries the `device-extension` scope, which opens only the
 * data planes that declare it, plus the tRPC grants a notification's expanded view needs, each
 * cut down to what the owner holds NOW. It lives 30 days; a registration pass with less than
 * half of that left, or whose grants differ from today's, mints the next one and lets the previous die after a short grace, answering
 * `rotated` meanwhile. The value is shown once, in the mint's answer; the row keeps only a hash.
 */
import type {
  CredentialScope,
  DeviceTokenMintInput,
  DeviceTokenMintResult,
  DeviceTokenSurface,
  DeviceTokenRevokeInput,
  DeviceTokenRevokeResult,
  IScopedLogger,
  TokenScope,
  UserScope,
} from '@dominevo/types'
import { DEVICE_CREDENTIAL_ADDON_ID, DEVICE_EXTENSION_SCOPE } from '@dominevo/types'
import type { CredentialTokenService } from '../core/auth/credential-token.service.js'
import { intersectScopes } from './scope-escalation.js'

/** How long one device credential lives. */
export const DEVICE_TOKEN_TTL_MS = 30 * 86_400_000
/** A registration pass mints the next credential when the live one has less than this fraction left. */
export const DEVICE_TOKEN_ROTATE_BELOW = 0.5
/** The credential a rotation replaced keeps working this long, for an extension mid-flight. */
export const DEVICE_TOKEN_ROTATION_GRACE_MS = 60 * 60_000

/** `createdBy` of every row this mint writes: lets the tokens list tell them apart. */
export const DEVICE_TOKEN_CREATOR = 'device-credential'

/**
 * The tRPC grants an extension needs, before they are cut to the owner's: the camera controls
 * of a notification, a camera's still, the recent tracks. Never an admin method.
 */
export const DEVICE_EXTENSION_GRANTS: readonly TokenScope[] = [
  { type: 'capability', target: 'camera-controls', access: ['view', 'create'] },
  { type: 'capability', target: 'device-tiles', access: ['view', 'create'] },
  { type: 'capability', target: 'snapshot', access: ['view'] },
  { type: 'capability', target: 'pipeline-analytics', access: ['view'] },
  // The person's own notification inbox (planning#1344, #1426), read side only: `view` reaches the reads;
  // the person's own session carries the writes (mark read, delete).
  { type: 'capability', target: 'notification-own-history', access: ['view'] },
  // The hub's calendars for the widget (planning#1364): both reads, and only for an owner who
  // holds the `calendars.view` feature (the grant is cut to what the owner holds). Revoking the feature
  // cuts it at the next verify (the verifier re-cuts a person's scopes, memoised for 30 s), with no wait for a rotation.
  { type: 'capability', target: 'calendars-read', access: ['view'] },
  // The forecast for the widget (planning#1660): the reads, for an owner who holds `weather.view`;
  // a read answers for the home, the places of the house and the owner's own. Searching and saving a
  // place need `create`, which it lacks.
  { type: 'capability', target: 'weather-forecast', access: ['view'] },
  // The walkie-talkie and the answer to a ring (planning#1305): its own cap, so the credential
  // never holds registration, adoption or unregistering; the provider cuts every call to the
  // credential's own device (`personal-device.not-this-device`).
  { type: 'capability', target: 'personal-device-self', access: ['view', 'create'] },
]

/**
 * A paired watch's own grants (planning#1282): its tiles, a live session through the owner's
 * reach (`Principal.liveViewOwner`, the same mechanism as a phone's), and the intercom for the
 * later audio. The camera controls of a notification are the phone's, never the watch's.
 */
export const WATCH_EXTENSION_GRANTS: readonly TokenScope[] = [
  { type: 'capability', target: 'device-tiles', access: ['view', 'create'] },
  { type: 'capability', target: 'webrtc-session', access: ['create'] },
  { type: 'capability', target: 'intercom', access: ['create'] },
  // The owner's own notification inbox (planning#1344, #1426), read side only (`view`).
  { type: 'capability', target: 'notification-own-history', access: ['view'] },
  // The forecast on the watch, the same reads as the phone's: no search, no saving (planning#1660).
  { type: 'capability', target: 'weather-forecast', access: ['view'] },
  // The watch's own walkie and call answers, for its own device only (planning#1305).
  { type: 'capability', target: 'personal-device-self', access: ['view', 'create'] },
]

/** The label of the row a credential of this surface writes. */
function labelOf(surface: DeviceTokenSurface, deviceId: number): string {
  return surface === 'watch' ? `watch device ${deviceId}` : `push device ${deviceId}`
}

/** The surface a row's label was written for, or `null` when no mint here wrote it. */
export function surfaceOfLabel(label: string, deviceId: number): DeviceTokenSurface | null {
  if (label === labelOf('watch', deviceId)) return 'watch'
  return label === labelOf('phone', deviceId) ? 'phone' : null
}

/** The grants a surface asks for, before they are cut to the owner's. */
export function deviceCredentialGrants(surface: DeviceTokenSurface): readonly TokenScope[] {
  return surface === 'watch' ? WATCH_EXTENSION_GRANTS : DEVICE_EXTENSION_GRANTS
}

/** What the mint reads of the owner: `null` when the user is gone or disabled. */
export interface DeviceOwnerFacts {
  readonly isAdmin: boolean
  readonly scopes: readonly UserScope[]
}

export interface DeviceCredentialDeps {
  readonly tokens: Pick<
    CredentialTokenService,
    'mint' | 'listByDevice' | 'revokeForDevice' | 'supersede'
  >
  readonly owner: (userId: string) => Promise<DeviceOwnerFacts | null>
  readonly now?: () => number
  readonly logger?: IScopedLogger
}

export interface DeviceCredentialProvider {
  mintDeviceToken(input: DeviceTokenMintInput): Promise<DeviceTokenMintResult>
  revokeDeviceTokens(input: DeviceTokenRevokeInput): Promise<DeviceTokenRevokeResult>
}

/** The transport's stamp on a call, or `null` when it carries none. */
function stampOf(input: object): string | null {
  const raw: unknown = Reflect.get(input, 'callerAddonId')
  return typeof raw === 'string' && raw.length > 0 ? raw : null
}

/** Refuse anyone but the personal devices addon: the owner of a phone's registration. */
export function requirePersonalDevices(
  input: object,
  what: string,
  logger: IScopedLogger | undefined,
): void {
  const stamp = stampOf(input)
  if (stamp === DEVICE_CREDENTIAL_ADDON_ID) return
  logger?.warn(`${what} refused: only the personal devices addon may do this`, {
    meta: { caller: stamp ?? 'unstamped' },
  })
  throw new Error(
    `live-view-link: ${what} refused — caller ${stamp ?? '(unstamped)'} is not allowed`,
  )
}

/** The scopes of one credential for this owner: the extension scope plus the grants the owner holds. */
export function deviceCredentialScopes(
  owner: DeviceOwnerFacts,
  surface: DeviceTokenSurface = 'phone',
): readonly CredentialScope[] {
  const wanted = deviceCredentialGrants(surface)
  const grants = owner.isAdmin ? [...wanted] : intersectScopes(wanted, owner.scopes)
  return [DEVICE_EXTENSION_SCOPE, ...grants]
}

/** One scope as a stable string: object keys and the access list sorted, so order never matters. */
function scopeKey(scope: CredentialScope): string {
  if (scope === '*') return '*'
  return JSON.stringify(
    Object.entries(scope)
      .map(([key, value]): [string, unknown] => [
        key,
        Array.isArray(value) ? value.map(String).toSorted() : value,
      ])
      .toSorted(([a], [b]) => a.localeCompare(b)),
  )
}

/** True when two scope lists hold the same scopes, whatever their order. */
export function sameScopes(a: readonly CredentialScope[], b: readonly CredentialScope[]): boolean {
  const left = a.map(scopeKey).toSorted()
  const right = b.map(scopeKey).toSorted()
  return left.length === right.length && left.every((k, i) => k === right[i])
}

export function createDeviceCredentialProvider(
  deps: DeviceCredentialDeps,
): DeviceCredentialProvider {
  const now = deps.now ?? Date.now
  return {
    async mintDeviceToken(input) {
      requirePersonalDevices(input, 'mintDeviceToken', deps.logger)
      const tags = { deviceId: input.deviceId }
      const surface = input.surface ?? 'phone'
      const owner = await deps.owner(input.ownerUserId)
      if (owner === null) {
        deps.logger?.info('device credential refused: the owner is not an enabled user', { tags })
        return { status: 'refused', reason: 'no-access' }
      }
      const at = now()
      const live = (await deps.tokens.listByDevice(input.deviceId)).filter(
        (token) =>
          token.revokedAt === null &&
          token.supersededBy === null &&
          token.expiresAt !== null &&
          token.expiresAt > at,
      )
      const current = live.find((token) => token.subjectId === input.ownerUserId)
      const scopes = deviceCredentialScopes(owner, surface)
      if (
        input.force !== true &&
        current !== undefined &&
        current.expiresAt !== null &&
        current.expiresAt - at >= DEVICE_TOKEN_TTL_MS * DEVICE_TOKEN_ROTATE_BELOW
      ) {
        // A credential minted before a grant joined the list never gets it by waiting: re-mint
        // when the stored grants differ from today's list cut to what the owner holds now.
        if (sameScopes(current.scopes, scopes)) {
          return { status: 'fresh', expiresAt: current.expiresAt }
        }
        deps.logger?.info('device credential re-minted: its grants changed', {
          tags,
          meta: { tokenId: current.id, reason: 'grants-changed' },
        })
      }
      const expiresAt = at + DEVICE_TOKEN_TTL_MS
      try {
        const minted = await deps.tokens.mint({
          subjectId: input.ownerUserId,
          createdBy: DEVICE_TOKEN_CREATOR,
          label: labelOf(surface, input.deviceId),
          scopes,
          expiresAt,
          deviceBinding: input.deviceId,
        })
        for (const old of live) {
          await deps.tokens.supersede(old.id, minted.record.id, at + DEVICE_TOKEN_ROTATION_GRACE_MS)
        }
        deps.logger?.info('device credential minted', {
          tags,
          meta: { tokenId: minted.record.id, expiresAt, rotated: live.length },
        })
        return { status: 'ok', token: minted.token, expiresAt }
      } catch (err) {
        deps.logger?.warn('device credential could not be minted', {
          tags,
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
        return { status: 'refused', reason: 'mint-failed' }
      }
    },

    async revokeDeviceTokens(input) {
      requirePersonalDevices(input, 'revokeDeviceTokens', deps.logger)
      const revoked = await deps.tokens.revokeForDevice(input.deviceId)
      // Asked for every deleted device by the removal reconcile, at each start and every six
      // hours, long after the credential went: only a call that revoked something is news.
      if (revoked > 0) {
        deps.logger?.info('device credentials revoked', {
          tags: { deviceId: input.deviceId },
          meta: { revoked },
        })
      } else {
        deps.logger?.debug('device credentials: none to revoke', {
          tags: { deviceId: input.deviceId },
        })
      }
      return { revoked }
    },
  }
}
