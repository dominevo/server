/**
 * The hub's gate in front of `/addon/:addonId/*` for an addon that serves a
 * data-plane: the path is canonicalised (or refused with 400) BEFORE the
 * route judges `access`, and the route reads the SAME canonical path back
 * through `canonicalPathOf` to match and to forward.
 *
 * It also marks every answer of the hub's OWN on a data-plane path `no-store` (a refusal, a limit, an error of
 * the framework): a kept 401 would hide the file from the person who signed in since. A proxied answer is
 * written past the framework's reply, so the addon's own cache header is the one the client gets.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { IScopedLogger } from '@dominevo/types'
import { canonicalizeDataPlanePath, rawAddonSubPath } from './canonical-path.js'

export interface CanonicalAddonPath {
  readonly subPath: string
  readonly forwardPath: string
}

const canonicalByRequest = new WeakMap<FastifyRequest, CanonicalAddonPath>()

/** The canonical path the guard computed for this request, if the addon has a data-plane. */
export function canonicalPathOf(request: FastifyRequest): CanonicalAddonPath | null {
  return canonicalByRequest.get(request) ?? null
}

export interface AddonPathGuardDeps {
  readonly hasDataPlane: (addonId: string) => boolean
  /** Whether a data-plane endpoint serves this canonical path (the addon's other routes keep their own policy). */
  readonly isDataPlanePath: (addonId: string, subPath: string) => boolean
  readonly logger: IScopedLogger
}

function addonIdOf(rawSubPathUrl: string): string | null {
  const qIdx = rawSubPathUrl.indexOf('?')
  const path = (qIdx >= 0 ? rawSubPathUrl.slice(0, qIdx) : rawSubPathUrl).replace(
    /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i,
    '',
  )
  const parts = path.split('/')
  if (parts[1] !== 'addon' || parts[2] === undefined || parts[2] === '') return null
  try {
    return decodeURIComponent(parts[2])
  } catch {
    return parts[2]
  }
}

export function registerAddonPathGuard(fastify: FastifyInstance, deps: AddonPathGuardDeps): void {
  fastify.addHook('onRequest', async (request, reply) => {
    const addonId = addonIdOf(request.url)
    if (addonId === null || !deps.hasDataPlane(addonId)) return
    const canonical = canonicalizeDataPlanePath(rawAddonSubPath(request.url))
    if (!canonical.ok) {
      deps.logger.warn('data-plane request refused: non-canonical path', {
        tags: { addonId },
        meta: { reason: canonical.reason },
      })
      return reply
        .status(400)
        .header('cache-control', 'no-store')
        .send({ error: 'invalid-path', reason: canonical.reason })
    }
    if (deps.isDataPlanePath(addonId, canonical.subPath)) reply.header('cache-control', 'no-store')
    canonicalByRequest.set(request, {
      subPath: canonical.subPath,
      forwardPath: canonical.forwardPath,
    })
  })
}
