/**
 * The system-side mint of a notification's live-view token (planning#971, slice B).
 *
 * `auth.mintToken` needs a login session; the exchange route of a notification
 * holds none, only a one-shot grant. This is the one place that turns that
 * grant into a credential, and it can only make ONE shape: a `share-view` /
 * `grid-view` scope over one device, `talk` absent, ten minutes. The subject is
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
  readonly now?: () => number
  readonly logger?: IScopedLogger
}

export function createLiveViewLinkProvider(
  deps: LiveViewLinkDeps,
): Pick<ILiveViewLinkProvider, 'mint'> {
  const now = deps.now ?? Date.now
  return {
    async mint(input: LiveViewMintInput): Promise<LiveViewMintResult> {
      const tags = { deviceId: input.cameraDeviceId }
      if (!(await deps.liveUser(input.subjectUserId))) {
        deps.logger?.info('live view token refused — the recipient is not an enabled user', {
          tags,
        })
        return { status: 'refused', reason: 'no-access' }
      }
      const scopes: readonly CredentialScope[] = [
        {
          type: 'share-view',
          grant: {
            kind: 'grid-view',
            deviceIds: [input.cameraDeviceId],
            control: true,
          },
        },
      ]
      const expiresAt = now() + LIVE_VIEW_TOKEN_TTL_SEC * 1000
      try {
        const minted = await deps.tokens.mint({
          subjectId: input.subjectUserId,
          createdBy: LIVE_VIEW_TOKEN_CREATOR,
          label: `Live view · device ${input.cameraDeviceId}`,
          scopes,
          expiresAt,
        })
        deps.logger?.info('live view token minted', {
          tags,
          meta: { tokenId: minted.record.id, expiresAt },
        })
        return { status: 'ok', shareToken: minted.token, expiresAt }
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
