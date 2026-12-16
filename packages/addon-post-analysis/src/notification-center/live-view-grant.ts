/**
 * The one producer of a live-view grant (planning#971).
 *
 * Mints the one-shot grant and builds its signed exchange URL. It knows nothing
 * of push: the notification dispatcher calls it per delivery today, and the
 * "Live" media of a rule's test (`produceTestMedia`) and the doorbell's live
 * page call it the same way later. The exchange itself is the plane's
 * `live-view` branch (`action-plane.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { NcLiveOmittedReason } from '@dominevo/types'
import {
  LIVE_VIEW_GRANT_ID_PREFIX,
  LIVE_VIEW_GRANT_TTL_MS,
  NcActionTokenRegistry,
  actionTtlMs,
} from './action-token.js'

export { LIVE_VIEW_GRANT_TTL_MS }

/** The viewer's embed page (`VIEWER_EMBED_PATH`). The query below is the viewer's contract, pinned by a spec. */
export const LIVE_VIEW_EMBED_PATH = '/viewer/dominevo/embed/index.html'

/** The page a live view loads: one camera, grid mode, automatic layout and quality, no names. */
export function buildLiveEmbedUrl(baseUrl: string, deviceId: number): string {
  const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl
  return `${base}${LIVE_VIEW_EMBED_PATH}?mode=grid&v=1&devices=${deviceId}&layout=auto&q=auto&names=0&chrome=watch`
}

export interface MintLiveViewGrantInput {
  readonly registry: NcActionTokenRegistry
  /** Signs the callback URL; null = the hub has no public address. */
  readonly mintUrl: (input: { id: string; expMs: number }) => Promise<string | null>
  readonly deviceId: number
  /** The recipient: the owner of the target. */
  readonly userId: string
  readonly notificationId: string
  readonly targetId?: string
  readonly now?: () => number
}

export type MintLiveViewGrantResult =
  | {
      readonly ok: true
      readonly grantId: string
      readonly url: string
      readonly expiresAt: number
    }
  | {
      readonly ok: false
      readonly reason: Extract<NcLiveOmittedReason, 'no-public-endpoint' | 'not-https'>
    }

export async function mintLiveViewGrant(
  input: MintLiveViewGrantInput,
): Promise<MintLiveViewGrantResult> {
  const now = input.now ?? ((): number => Date.now())
  const id = `${LIVE_VIEW_GRANT_ID_PREFIX}${randomUUID().replace(/-/g, '')}`
  const expiresAt = now() + actionTtlMs({ kind: 'live-view' })
  const url = await input.mintUrl({ id, expMs: expiresAt })
  if (url === null) return { ok: false, reason: 'no-public-endpoint' }
  // A live page is shown by the phone and its token travels in the URL fragment: https only.
  if (!url.startsWith('https://')) return { ok: false, reason: 'not-https' }
  input.registry.put({
    kind: 'live-view',
    id,
    deviceId: input.deviceId,
    userId: input.userId,
    notificationId: input.notificationId,
    actionId: 'live',
    ...(input.targetId !== undefined ? { targetId: input.targetId } : {}),
    expiresAt,
  })
  return { ok: true, grantId: id, url, expiresAt }
}
