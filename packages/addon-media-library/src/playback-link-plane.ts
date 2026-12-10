import type { IncomingMessage, ServerResponse } from 'node:http'
import type { IScopedLogger } from '@dominevo/types'
import { parseVerifiedPlaybackLink } from './playback-link.js'

type PlaneHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

export interface LinkPlaneDeps {
  /** The per-install signing secret; `null` while the store cannot give it (the plane then refuses everything). */
  readonly secret: () => Promise<string | null>
  readonly now: () => number
  /** The SAME handlers the authenticated planes use: Range, roots and the catalogue stay in one place. */
  readonly file: PlaneHandler
  readonly subtitle: PlaneHandler
  readonly logger: IScopedLogger
}

function refuse(res: ServerResponse, status: number): void {
  res.writeHead(status, { 'Content-Length': 0, 'Referrer-Policy': 'no-referrer' })
  res.end()
}

/**
 * The PUBLIC `link` plane: `GET|HEAD /file/<itemId>?exp&sig` and `/subtitle/<itemId>/<sidecarId>?exp&sig`.
 * The signature is the only authority; it is checked before anything else is read, then the request is
 * handed to the file or subtitle handler as if it were theirs.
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
    res.setHeader('Referrer-Policy', 'no-referrer')
    req.url = verified.innerUrl
    await (verified.target.kind === 'file' ? deps.file(req, res) : deps.subtitle(req, res))
  }
}
