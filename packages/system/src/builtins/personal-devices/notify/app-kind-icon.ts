import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib'
import type { IAddonHttpRoute } from '@dominevo/types'

/** The addon id: also the `/addon/<id>/...` route prefix the icons are served under. */
export const PERSONAL_DEVICES_ROUTE_ID = 'provider-personal-devices'

/** The media type of the logo both target kinds show. */
export const APP_KIND_ICON_MEDIA_TYPE = 'image/svg+xml'

/** The Dominevo logo (the admin UI's favicon mark), bundled so the addon needs no file at runtime. */
export const DOMINEVO_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none"><style>.b{fill:#e7e5e4}.o{stroke:#57534e}@media (prefers-color-scheme:dark){.b{fill:#292524}.o{stroke:#a8a29e}}</style><g transform="translate(32 33) scale(0.925) translate(-32 -34)"><ellipse cx="32" cy="41" rx="26" ry="8.2" fill="none" class="o" stroke="#57534e" stroke-width="3.6" stroke-linecap="round" transform="rotate(-14 32 41)"/><defs><linearGradient id="g11" x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="#f59e42"/><stop offset="1" stop-color="#e67e22"/></linearGradient></defs><path d="M32 5 C44 19 53 29 53 40 a21 21 0 0 1 -42 0 C11 29 20 19 32 5 Z" fill="url(#g11)"/><path d="M36.5 13 C42 20 47 26.5 49.5 33" stroke="#fafaf9" stroke-opacity="0.45" stroke-width="2.4" stroke-linecap="round" fill="none"/><circle cx="32" cy="42" r="10.5" fill="#1c1917"/><circle cx="32" cy="42" r="10.5" fill="none" stroke="#0c0a09" stroke-opacity="0.35" stroke-width="1.2"/><circle cx="32" cy="42" r="5.6" fill="#44403c"/><circle cx="32" cy="42" r="2.4" fill="#0c0a09"/><circle cx="34.6" cy="39.4" r="2" fill="#fafaf9"/><defs><clipPath id="c12"><rect x="0" y="41" width="64" height="30"/></clipPath></defs><g transform="rotate(-14 32 41)"><ellipse cx="32" cy="41" rx="26" ry="8.2" fill="none" class="o" stroke="#57534e" stroke-width="3.6" stroke-linecap="round" clip-path="url(#c12)"/></g><circle cx="57.23" cy="34.71" r="5" fill="#f59e42" stroke="#292524" stroke-width="2"/><circle cx="6.77" cy="47.29" r="3.8" fill="#fafaf9" stroke="#f59e42" stroke-width="1.8"/></g><g transform="translate(32 32) scale(1) translate(-32 -32)"><circle class="b" cx="48.5" cy="48.5" r="13.7"/><circle cx="48.5" cy="48.5" r="11.5" fill="#e67e22"/><g transform="translate(48.5 48.5) scale(0.5941666666666666) translate(-12 -12)" fill="none" stroke="#fafaf9" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/></g></g></svg>`

/** The stable root-relative icon URL of a target kind of this addon. */
export function appKindIconUrl(kind: string): string {
  return `/addon/${PERSONAL_DEVICES_ROUTE_ID}/icons/${kind}`
}

/** One day; the logo is immutable per addon version. */
const CACHE_CONTROL = 'public, max-age=86400, immutable'

type ContentCoding = 'br' | 'gzip' | 'deflate'

const IDENTITY = Buffer.from(DOMINEVO_LOGO_SVG, 'utf8')
const ENCODED: Readonly<Record<ContentCoding, Uint8Array>> = {
  br: brotliCompressSync(IDENTITY),
  gzip: gzipSync(IDENTITY),
  deflate: deflateSync(IDENTITY),
}

/** The best coding the client accepts, or null for identity. */
function negotiate(acceptEncoding: string): ContentCoding | null {
  const tokens = acceptEncoding
    .toLowerCase()
    .split(',')
    .map((part) => part.trim().split(';')[0]?.trim())
  for (const coding of ['br', 'gzip', 'deflate'] as const) {
    if (tokens.includes(coding)) return coding
  }
  return null
}

/**
 * One public GET route per target kind, all serving the logo. The addon owns `content-encoding`:
 * the hub's compressor emits an empty brotli stream for a compressible body over 1 KiB on a
 * bridged route, and leaves a response that already carries a coding alone.
 */
export function appKindIconRoutes(kinds: readonly string[]): readonly IAddonHttpRoute[] {
  return kinds.map((kind) => ({
    method: 'GET',
    path: `/icons/${kind}`,
    access: 'public',
    description: `The Dominevo logo (${APP_KIND_ICON_MEDIA_TYPE}) for the '${kind}' notification target kind.`,
    handler: async (request, reply) => {
      const coding = negotiate(String(request.headers['accept-encoding'] ?? ''))
      reply
        .code(200)
        .type(APP_KIND_ICON_MEDIA_TYPE)
        .header('cache-control', CACHE_CONTROL)
        .header('vary', 'accept-encoding')
      if (coding !== null) reply.header('content-encoding', coding)
      reply.send(coding !== null ? ENCODED[coding] : IDENTITY)
    },
  }))
}
