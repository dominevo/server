/**
 * The pure decisions behind a framed hub app (`app-view.ts`): what a request may
 * ask, which session partition a hub's view uses, which navigations stay inside
 * the view, and whether the renderer's rectangle is acceptable. No Electron here.
 */
import type { DesktopAppViewBounds, DesktopAppViewRefusal } from '@dominevo/viewer-bridge'

/** Open views at once; a viewer frames one app at a time, a few more cover a fast switch. */
export const MAX_APP_VIEWS = 4

/** The hub path a handoff landing must have (the same prefix the viewer checks its mint against). */
export const APP_VIEW_HANDOFF_PREFIX = '/api/auth/browser-handoff?'

/** One persisted session per hub origin: the cookie the handoff sets stays that hub's. */
export function appViewPartition(origin: string): string {
  return `persist:hub-app:${encodeURIComponent(origin.toLowerCase())}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function parseBounds(value: unknown): DesktopAppViewBounds | null {
  if (!isRecord(value)) return null
  const { x, y, width, height } = value
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number'
  ) {
    return null
  }
  return { x, y, width, height }
}

/** A finite, non-empty rectangle that lies inside the window's content area. */
export function boundsInside(
  bounds: DesktopAppViewBounds,
  content: { readonly width: number; readonly height: number },
): boolean {
  const values = [bounds.x, bounds.y, bounds.width, bounds.height]
  if (!values.every((n) => Number.isFinite(n))) return false
  if (bounds.width <= 0 || bounds.height <= 0 || bounds.x < 0 || bounds.y < 0) return false
  return bounds.x + bounds.width <= content.width && bounds.y + bounds.height <= content.height
}

export interface ValidOpenRequest {
  readonly hubOrigin: string
  readonly handoffUrl: string
  readonly loadAfterUrl: string | null
  readonly bounds: DesktopAppViewBounds
}

export type OpenRequestVerdict =
  | { readonly ok: true; readonly request: ValidOpenRequest }
  | { readonly ok: false; readonly reason: DesktopAppViewRefusal }

function originOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null
  } catch {
    return null
  }
}

/** Judge a renderer's open request. Everything in it is untrusted. */
export function judgeOpenRequest(
  raw: unknown,
  preparedOrigins: ReadonlySet<string>,
  content: { readonly width: number; readonly height: number },
): OpenRequestVerdict {
  if (!isRecord(raw)) return { ok: false, reason: 'invalid-request' }
  const { hubOrigin, handoffUrl, loadAfter } = raw
  if (typeof hubOrigin !== 'string' || typeof handoffUrl !== 'string') {
    return { ok: false, reason: 'invalid-request' }
  }
  if (loadAfter !== null && typeof loadAfter !== 'string') {
    return { ok: false, reason: 'invalid-request' }
  }
  const origin = originOf(hubOrigin)
  if (origin === null || origin !== hubOrigin) return { ok: false, reason: 'invalid-request' }
  if (!preparedOrigins.has(origin)) return { ok: false, reason: 'origin-not-prepared' }
  if (originOf(handoffUrl) !== origin) return { ok: false, reason: 'handoff-outside-origin' }
  const handoff = new URL(handoffUrl)
  if (!`${handoff.pathname}${handoff.search}`.startsWith(APP_VIEW_HANDOFF_PREFIX)) {
    return { ok: false, reason: 'handoff-outside-origin' }
  }
  let loadAfterUrl: string | null = null
  if (loadAfter !== null) {
    // A hub-relative path only: `//other` and `/\other` would resolve off the hub.
    if (!/^\/(?![/\\])/.test(loadAfter) || originOf(`${origin}${loadAfter}`) !== origin) {
      return { ok: false, reason: 'invalid-request' }
    }
    loadAfterUrl = `${origin}${loadAfter}`
  }
  const bounds = parseBounds(raw['bounds'])
  if (bounds === null || !boundsInside(bounds, content)) {
    return { ok: false, reason: 'invalid-bounds' }
  }
  return { ok: true, request: { hubOrigin: origin, handoffUrl, loadAfterUrl, bounds } }
}

export type AppViewNavigation =
  | { readonly action: 'allow' }
  | { readonly action: 'external'; readonly url: string }
  | { readonly action: 'deny' }

/** A navigation inside the view: the hub origin stays, any other web link goes to the system browser. */
export function classifyAppViewNavigation(url: string, hubOrigin: string): AppViewNavigation {
  const origin = originOf(url)
  if (origin === null) return { action: 'deny' }
  return origin === hubOrigin ? { action: 'allow' } : { action: 'external', url }
}

/** The only permissions a framed hub page may hold, and only on its own hub origin. */
const ALLOWED_APP_VIEW_PERMISSIONS: ReadonlySet<string> = new Set([
  'clipboard-sanitized-write',
  'fullscreen',
])

/** Default deny: camera, microphone, notifications, location, HID, display capture... */
export function decideAppViewPermission(
  permission: string,
  requestingUrl: string,
  hubOrigin: string,
): boolean {
  return ALLOWED_APP_VIEW_PERMISSIONS.has(permission) && originOf(requestingUrl) === hubOrigin
}
