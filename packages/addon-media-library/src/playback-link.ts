/**
 * Signed, expiring links to the bytes of ONE item, for a `<video>` that cannot send a credential.
 *
 * A web page on another origin than the hub (the desktop viewer on `dominevo-viewer://app/`, the
 * hosted PWA) has no header a `<video>` element can carry and no cookie that authenticates
 * cross-origin (D707). The `file` and `subtitle` planes are `viewer` access, so they refuse it. This is
 * the snapshot link pattern (D720) over the same two handlers: a cap method mints a link, a PUBLIC
 * plane verifies it and delegates, so the HMAC is the authority and Range works untouched (D1147).
 *
 * What is signed: `<kind>:<userId>:<itemId>[/<sidecarId>]` and the expiry. The kind and the item are
 * inside the signature, so a link for item A cannot fetch item B and a video link cannot fetch a
 * subtitle. The person is the one the link was minted for: whoever holds the link sees what that
 * person may see now, not what they could see when it was made (D1254).
 * `offsetMs` on a subtitle link is NOT signed: it only shifts cues of the signed file.
 *
 * Pure: the addon owns the secret and the clock.
 */
import { signExpiringUrl, verifyExpiringUrl } from '@dominevo/types/node'
import { HUB_PLANE_BASE, type LibraryStore } from './library-store.js'

export const LINK_PLANE_PREFIX = 'link'

const MIN_TTL_MS = 2 * 60 * 60_000
const MAX_TTL_MS = 12 * 60 * 60_000
const TAIL_MS = 30 * 60_000
/** The expiry is rounded UP to this, so a link is the same URL for a quarter of an hour and the client cache keeps it. */
export const PLAYBACK_LINK_EXP_BUCKET_MS = 15 * 60_000

/**
 * How long a link lives. A film plays for hours and the player keeps issuing Range requests until the
 * end, so the link must outlive the whole session: `max(duration x 1.5 + 30 min, 2 h)`, capped at 12 h
 * (an unknown duration gets the 2 h floor). The exposure of a leaked link is one item, read-only.
 */
export function playbackLinkTtlMs(durationMs: number | null): number {
  const wanted = durationMs === null ? 0 : durationMs * 1.5 + TAIL_MS
  return Math.min(Math.max(wanted, MIN_TTL_MS), MAX_TTL_MS)
}

/** The bucketed expiry of a link minted at `nowMs`; always at least `nowMs + ttl`. */
export function playbackLinkExpiry(nowMs: number, durationMs: number | null): number {
  return (
    Math.ceil((nowMs + playbackLinkTtlMs(durationMs)) / PLAYBACK_LINK_EXP_BUCKET_MS) *
    PLAYBACK_LINK_EXP_BUCKET_MS
  )
}

export type PlaybackLinkTarget =
  | { readonly kind: 'file'; readonly itemId: string }
  | { readonly kind: 'subtitle'; readonly itemId: string; readonly sidecarId: string }

function signedId(userId: string, target: PlaybackLinkTarget): string {
  // Encoded: an id that holds a `:` cannot read as another person's item.
  const who = encodeURIComponent(userId)
  return target.kind === 'file'
    ? `file:${who}:${target.itemId}`
    : `subtitle:${who}:${target.itemId}/${target.sidecarId}`
}

export interface BuildPlaybackLinksInput {
  /** Root-relative plane base, e.g. `/addon/media-library`. */
  readonly planeBase: string
  /** The person the links are for: every request of the link is judged as theirs. */
  readonly userId: string
  readonly itemId: string
  readonly sidecarIds: readonly string[]
  readonly durationMs: number | null
  readonly secret: string
  readonly nowMs: number
}

export interface BuiltPlaybackLinks {
  readonly video: string
  readonly subtitles: Record<string, string>
  readonly expiresAt: number
}

function linkUrl(
  base: string,
  userId: string,
  target: PlaybackLinkTarget,
  secret: string,
  exp: number,
): string {
  const path =
    target.kind === 'file'
      ? `file/${encodeURIComponent(target.itemId)}`
      : `subtitle/${encodeURIComponent(target.itemId)}/${encodeURIComponent(target.sidecarId)}`
  const sig = signExpiringUrl(secret, signedId(userId, target), exp)
  return `${base}/${LINK_PLANE_PREFIX}/${path}?u=${encodeURIComponent(userId)}&exp=${String(exp)}&sig=${sig}`
}

/** Root-relative on purpose: the client already holds the hub address it called with. */
export function buildPlaybackLinks(input: BuildPlaybackLinksInput): BuiltPlaybackLinks {
  const base = input.planeBase.replace(/\/+$/, '')
  const expiresAt = playbackLinkExpiry(input.nowMs, input.durationMs)
  const subtitles: Record<string, string> = {}
  for (const sidecarId of input.sidecarIds)
    subtitles[sidecarId] = linkUrl(
      base,
      input.userId,
      { kind: 'subtitle', itemId: input.itemId, sidecarId },
      input.secret,
      expiresAt,
    )
  return {
    video: linkUrl(
      base,
      input.userId,
      { kind: 'file', itemId: input.itemId },
      input.secret,
      expiresAt,
    ),
    subtitles,
    expiresAt,
  }
}

/** A verified request: the URL the underlying plane handler is given (its own, handler-relative). */
export interface VerifiedPlaybackLink {
  /** The person the link was minted for. */
  readonly userId: string
  readonly target: PlaybackLinkTarget
  readonly innerUrl: string
}

/**
 * Parse and VERIFY in one step so the item id cannot be used before the signature is checked. `null`
 * is one answer for malformed, tampered and expired alike: a public route must not be probed.
 */
export function parseVerifiedPlaybackLink(
  url: string,
  secret: string,
  nowMs: number,
): VerifiedPlaybackLink | null {
  const qIdx = url.indexOf('?')
  const rawPath = qIdx === -1 ? url : url.slice(0, qIdx)
  const params = new URLSearchParams(qIdx === -1 ? '' : url.slice(qIdx + 1))
  let segments: string[]
  try {
    segments = rawPath
      .replace(/^\/+/, '')
      .split('/')
      .map((segment) => decodeURIComponent(segment))
  } catch {
    return null
  }
  const [kind, itemId, sidecarId, ...rest] = segments
  if (itemId === undefined || itemId === '' || rest.length > 0) return null
  let target: PlaybackLinkTarget
  if (kind === 'file' && sidecarId === undefined) target = { kind: 'file', itemId }
  else if (kind === 'subtitle' && sidecarId !== undefined && sidecarId !== '')
    target = { kind: 'subtitle', itemId, sidecarId }
  else return null
  const userId = params.get('u')
  if (userId === null || userId === '') return null
  const ok = verifyExpiringUrl({
    secret,
    id: signedId(userId, target),
    exp: params.get('exp') ?? undefined,
    sig: params.get('sig') ?? undefined,
    nowMs,
  })
  if (!ok) return null
  if (target.kind === 'file') return { userId, target, innerUrl: `/${encodeURIComponent(itemId)}` }
  const offset = params.get('offsetMs')
  return {
    userId,
    target,
    innerUrl: `/${encodeURIComponent(itemId)}/${encodeURIComponent(target.sidecarId)}${
      offset === null ? '' : `?offsetMs=${encodeURIComponent(offset)}`
    }`,
  }
}

/** How the hub mints a playback link: the signing secret (or `null`, deferred) and the clock. */
export interface PlaybackLinkSigner {
  readonly secret: () => Promise<string | null>
  readonly now: () => number
}

export interface PlaybackLinkMintDeps {
  readonly store: Pick<LibraryStore, 'playbackLinkSource'>
  readonly signer: PlaybackLinkSigner
}

export interface MintedPlaybackLinks {
  readonly links: BuiltPlaybackLinks
  /** What the probe read, `null` when it could not. */
  readonly durationMs: number | null
}

/**
 * The one way a link is minted for a USER: `getPlaybackLinks` (the caller) and a cast session (the
 * user who started it) both come here. `null` when the item is unknown, blocked for that user or has
 * no file; throws while the signing secret is not ready.
 */
export async function mintPlaybackLinksFor(
  deps: PlaybackLinkMintDeps,
  userId: string,
  itemId: string,
): Promise<MintedPlaybackLinks | null> {
  const source = await deps.store.playbackLinkSource(userId, itemId)
  if (source === null) return null
  const secret = await deps.signer.secret()
  if (secret === null)
    throw new Error('playback links are unavailable: the signing secret is not ready')
  return {
    durationMs: source.durationMs,
    links: buildPlaybackLinks({
      planeBase: HUB_PLANE_BASE,
      userId,
      itemId,
      sidecarIds: source.sidecarIds,
      durationMs: source.durationMs,
      secret,
      nowMs: deps.signer.now(),
    }),
  }
}
