/**
 * The hub's gate in front of `/addon/:addonId/*` for an addon that serves a
 * data-plane: the path is canonicalised (or refused with 400) BEFORE the
 * route judges `access`, and the route reads the SAME canonical path back
 * through `canonicalPathOf` to match and to forward.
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
      return reply.status(400).send({ error: 'invalid-path', reason: canonical.reason })
    }
    canonicalByRequest.set(request, {
      subPath: canonical.subPath,
      forwardPath: canonical.forwardPath,
    })
  })
}
