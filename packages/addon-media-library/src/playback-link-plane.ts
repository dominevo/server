import type { ServerResponse } from 'node:http'
import {
  type PersonPlaneHandler,
  type PlaneAccessDeps,
  type PlaneHandler,
  serveAs,
} from './plane-access.js'
import { parseVerifiedPlaybackLink } from './playback-link.js'

export interface LinkPlaneDeps extends PlaneAccessDeps {
  /** The per-install signing secret; `null` while the store cannot give it (the plane then refuses everything). */
  readonly secret: () => Promise<string | null>
  readonly now: () => number
  /** Whether the person a link was made for still has an enabled account with the Media right; throws when that cannot be read. */
  readonly makerIsActive: (userId: string) => Promise<boolean>
  /** The SAME handlers the authenticated planes use: Range, roots and the catalogue stay in one place. */
  readonly file: PersonPlaneHandler
  readonly subtitle: PersonPlaneHandler
}

function refuse(res: ServerResponse, status: number): void {
  res.writeHead(status, { 'Content-Length': 0, 'Referrer-Policy': 'no-referrer' })
  res.end()
}

/**
 * The PUBLIC `link` plane: `GET|HEAD /file/<itemId>?u&exp&sig` and `/subtitle/<itemId>/<sidecarId>?u&exp&sig`.
 * The signature is the only authority; it is checked before anything else is read. The request is then
 * served as the person the link was signed for, by the file or subtitle handler: what was hidden from
 * them since stops playing, and nobody named by a header changes whose link it is (D1254).
 */
export function createLinkPlaneHandler(deps: LinkPlaneDeps): PlaneHandler {
  return async (req, res) => {
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Length': 0, Allow: 'GET, HEAD' })
      res.end()
      return
    }
    const secret = await deps.secret()
    if (secret === null) {
      deps.logger.warn('playback link refused: signing secret unavailable', {
        meta: { reason: 'no-secret' },
      })
      return refuse(res, 503)
    }
    const verified = parseVerifiedPlaybackLink(req.url ?? '/', secret, deps.now())
    if (verified === null) {
      deps.logger.info('playback link refused', { meta: { reason: 'bad-or-expired' } })
      return refuse(res, 403)
    }
    let active: boolean
    try {
      active = await deps.makerIsActive(verified.userId)
    } catch (error) {
      deps.logger.warn('playback link refused: the accounts or their rights cannot be read', {
        meta: {
          reason: 'accounts-unreadable',
          userId: verified.userId,
          error: error instanceof Error ? error.message : String(error),
        },
      })
      return refuse(res, 503)
    }
    if (!active) {
      deps.logger.info('playback link refused: its person may not use Media any more', {
        meta: { reason: 'not-allowed', userId: verified.userId },
      })
      return refuse(res, 403)
    }
    res.setHeader('Referrer-Policy', 'no-referrer')
    req.url = verified.innerUrl
    const handler = verified.target.kind === 'file' ? deps.file : deps.subtitle
    await serveAs(deps, handler, req, res, verified.userId)
  }
}
