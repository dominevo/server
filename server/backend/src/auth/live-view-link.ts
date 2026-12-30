/**
 * The system-side mint of a notification's live-view token (planning#971, slice B; stateless
 * since planning#1439).
 *
 * The phone's device credential reaches `live/<dlv>`; this turns that into the token the embed
 * page loads with. It is STATELESS: a signed claim set over ONE camera for the recipient, ten
 * minutes, no stored row (so no row to sweep and no list entry), carrying `talk` only when the
 * camera has two-way audio and the user may talk on it. The subject is the notification's
 * recipient, so the verifier cuts the token to what that user may see and ends it with the user.
 */
import { randomUUID } from 'node:crypto'
import type {
  ILiveViewLinkProvider,
  LiveViewMintInput,
  LiveViewMintResult,
  LiveViewTokenPayload,
} from '@dominevo/types'
import type {
  IScopedLogger,
  LiveViewEndGrantsInput,
  LiveViewEndGrantsResult,
} from '@dominevo/types'
import { requirePersonalDevices } from './device-credential.js'
import type { LiveViewGrants } from './live-view-grants.js'
import { LIVE_VIEW_TOKEN_TTL_SEC } from './live-view-token-ttl.js'

export { LIVE_VIEW_TOKEN_TTL_SEC }

/** The one thing the mint needs of the signer: sign a payload for `ttlSec`. */
export interface LiveViewTokenSigner {
  signLiveViewToken(claims: LiveViewTokenPayload, ttlSec: number): string
}

export interface LiveViewLinkDeps {
  readonly signer: LiveViewTokenSigner
  /** Is this user id an enabled user right now (fail closed). */
  readonly liveUser: (userId: string) => Promise<boolean>
  /** Does the camera support two-way audio: an `intercom` binding, the talk plane's own rule (`hasIntercomBinding`). */
  readonly cameraHasTwoWayAudio: (deviceId: number) => Promise<boolean>
  /** May this user talk on this camera, by the authority that gates `intercom.startSession`. */
  readonly subjectMayTalk: (userId: string, deviceId: number) => Promise<boolean>
  /** The allow list of the refs (D1336); without it no ref can be minted. */
  readonly grants?: Pick<LiveViewGrants, 'allow' | 'end' | 'endAll'>
  readonly now?: () => number
  readonly logger?: IScopedLogger
}

export function createLiveViewLinkProvider(
  deps: LiveViewLinkDeps,
): Pick<ILiveViewLinkProvider, 'mint' | 'endGrants'> {
  const now = deps.now ?? Date.now
  /** Talk is granted only when both hold; a failed read withholds it (fail closed), never refuses the view. */
  const talkDecision = async (input: LiveViewMintInput): Promise<boolean> => {
    const tags = { deviceId: input.cameraDeviceId }
    try {
      if (!(await deps.cameraHasTwoWayAudio(input.cameraDeviceId))) {
        deps.logger?.info('live view token minted without talk — the camera has no two-way audio', {
          tags,
        })
        return false
      }
      if (!(await deps.subjectMayTalk(input.subjectUserId, input.cameraDeviceId))) {
        deps.logger?.info(
          'live view token minted without talk — the user is not allowed to talk on it',
          {
            tags,
          },
        )
        return false
      }
    } catch (err) {
      deps.logger?.warn('live view token minted without talk — the talk checks could not be read', {
        tags,
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
    deps.logger?.info('live view token minted with talk granted', { tags })
    return true
  }
  return {
    async mint(input: LiveViewMintInput): Promise<LiveViewMintResult> {
      const tags = { deviceId: input.cameraDeviceId }
      const { grantRef, holderDeviceId } = input
      if (grantRef !== undefined) requirePersonalDevices(input, 'mint with a grant', deps.logger)
      if (!(await deps.liveUser(input.subjectUserId))) {
        deps.logger?.info('live view token refused — the recipient is not an enabled user', {
          tags,
        })
        return { status: 'refused', reason: 'no-access' }
      }
      const talk = input.talk && (await talkDecision(input))
      const expiresAt = now() + LIVE_VIEW_TOKEN_TTL_SEC * 1000
      try {
        const token = deps.signer.signLiveViewToken(
          {
            kind: 'live-view',
            sub: input.subjectUserId,
            jti: randomUUID(),
            deviceId: input.cameraDeviceId,
            talk,
            ...(grantRef === undefined ? {} : { grantRef }),
          },
          LIVE_VIEW_TOKEN_TTL_SEC,
        )
        // Registered in the same turn as the signature: an end that came first refuses it.
        if (
          grantRef !== undefined &&
          deps.grants?.allow(grantRef, expiresAt, holderDeviceId) !== true
        ) {
          deps.logger?.warn('live view token refused — its grant is not allowed', { tags })
          return { status: 'refused', reason: 'mint-failed' }
        }
        deps.logger?.info('live view token minted', { tags, meta: { expiresAt } })
        return { status: 'ok', token, expiresAt, talk }
      } catch (err) {
        deps.logger?.warn('live view token could not be minted', {
          tags,
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
        return { status: 'refused', reason: 'mint-failed' }
      }
    },
    async endGrants(input: LiveViewEndGrantsInput): Promise<LiveViewEndGrantsResult> {
      requirePersonalDevices(input, 'endGrants', deps.logger)
      if (deps.grants === undefined) return { ended: 0 }
      const ended = input.all === true ? deps.grants.endAll() : deps.grants.end(input.refs ?? [])
      deps.logger?.info('live view grants ended', { meta: { ended, all: input.all === true } })
      return { ended }
    },
  }
}
