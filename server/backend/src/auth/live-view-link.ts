/**
 * The system-side mint of a notification's live-view token (planning#971, slice B).
 *
 * `auth.mintToken` needs a login session; the exchange route of a notification
 * holds none, only a one-shot grant. This is the one place that turns that
 * grant into a credential, and it can only make ONE shape: a `share-view` /
 * `grid-view` scope over one device, ten minutes. `talk` is set only when the caller
 * asked for it, the camera has two-way audio and the user may talk on it. The subject is
 * the notification's recipient, so the verifier cuts the token to what that
 * user may see and ends it with the user.
 */
import type {
  ILiveViewLinkProvider,
  LiveViewMintInput,
  LiveViewMintResult,
  CredentialScope,
} from '@dominevo/types'
import type { IScopedLogger } from '@dominevo/types'
import type { CredentialTokenService } from '../core/auth/credential-token.service.js'

/** How long a live-view token lives. The bound on a live session, with one exchange per grant. */
export const LIVE_VIEW_TOKEN_TTL_SEC = 600

/** `createdBy` of every row this mint writes: lets the tokens list tell them apart. */
export const LIVE_VIEW_TOKEN_CREATOR = 'live-view'

export interface LiveViewLinkDeps {
  readonly tokens: Pick<CredentialTokenService, 'mint'>
  /** Is this user id an enabled user right now (fail closed). */
  readonly liveUser: (userId: string) => Promise<boolean>
  /** Does the camera support two-way audio: an `intercom` binding, the talk plane's own rule (`hasIntercomBinding`). */
  readonly cameraHasTwoWayAudio: (deviceId: number) => Promise<boolean>
  /** May this user talk on this camera, by the authority that gates `intercom.startSession`. */
  readonly subjectMayTalk: (userId: string, deviceId: number) => Promise<boolean>
  readonly now?: () => number
  readonly logger?: IScopedLogger
}

export function createLiveViewLinkProvider(
  deps: LiveViewLinkDeps,
): Pick<ILiveViewLinkProvider, 'mint'> {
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
      if (!(await deps.liveUser(input.subjectUserId))) {
        deps.logger?.info('live view token refused — the recipient is not an enabled user', {
          tags,
        })
        return { status: 'refused', reason: 'no-access' }
      }
      const controlsOnly = input.controlsOnly === true
      const talk = !controlsOnly && input.talk && (await talkDecision(input))
      const scopes: readonly CredentialScope[] = [
        {
          type: 'share-view',
          grant: {
            kind: controlsOnly ? 'controls-view' : 'grid-view',
            deviceIds: [input.cameraDeviceId],
            control: true,
            ...(talk ? { talk: true } : {}),
          },
        },
      ]
      const expiresAt = now() + LIVE_VIEW_TOKEN_TTL_SEC * 1000
      try {
        const minted = await deps.tokens.mint({
          subjectId: input.subjectUserId,
          createdBy: LIVE_VIEW_TOKEN_CREATOR,
          label: `${controlsOnly ? 'Linked devices' : 'Live view'} · device ${input.cameraDeviceId}`,
          scopes,
          expiresAt,
        })
        deps.logger?.info('live view token minted', {
          tags,
          meta: { tokenId: minted.record.id, expiresAt },
        })
        return { status: 'ok', shareToken: minted.token, expiresAt, talk }
      } catch (err) {
        deps.logger?.warn('live view token could not be minted', {
          tags,
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
        return { status: 'refused', reason: 'mint-failed' }
      }
    },
  }
}
