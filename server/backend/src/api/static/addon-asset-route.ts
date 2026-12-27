import type { FastifyInstance } from 'fastify'
import type { IScopedLogger } from '@dominevo/types'
import {
  type AddonAssetRoot,
  readAddonAssetResponse,
  readPinnedAddonAssetResponse,
  resolveAddonAssetFile,
} from './addon-asset-response'
import type { AssetDigests } from './asset-digests'

const MAX_REFUSED_KEYS = 256

export interface AddonAssetRouteDeps {
  readonly rootOf: (addonId: string) => AddonAssetRoot | null
  readonly digests: AssetDigests
  readonly logger: Pick<IScopedLogger, 'debug'>
}

interface AddonAssetRequest {
  Params: { addonId: string; '*': string }
  /** Unvalidated: a repeated parameter arrives as a list. */
  Querystring: { sha256?: unknown }
}

/**
 * `GET /api/addon-assets/<addonId>/<path>`: icons and native app bundles from an addon's asset
 * root. With `?sha256=` it answers those exact bytes or 409 (D1297). Which files exist for a caller
 * is settled before the parameter is looked at.
 */
export function registerAddonAssetRoute(fastify: FastifyInstance, deps: AddonAssetRouteDeps): void {
  const refusedAssetKeys = new Set<string>()
  let refusedAssetKeysFullLogged = false

  const logRefusal = (addonId: string, reason: string, assetPath: string): void => {
    const refusedKey = `${addonId}|${reason}|${assetPath}`
    if (refusedAssetKeys.has(refusedKey)) return
    if (refusedAssetKeys.size < MAX_REFUSED_KEYS) {
      refusedAssetKeys.add(refusedKey)
      deps.logger.debug('addon asset path refused', {
        tags: { addonId },
        meta: { reason, path: assetPath },
      })
    } else if (!refusedAssetKeysFullLogged) {
      refusedAssetKeysFullLogged = true
      deps.logger.debug(
        'addon asset refusals: dedupe table full, further refusals are not logged',
        { tags: { addonId } },
      )
    }
  }

  fastify.get<AddonAssetRequest>('/api/addon-assets/:addonId/*', async (request, reply) => {
    const { addonId } = request.params
    const assetPath = request.params['*'] ?? ''

    const root = deps.rootOf(addonId)
    if (!root) return reply.code(404).send({ error: 'Addon not found' })

    const resolved = resolveAddonAssetFile(root, assetPath)
    if (!resolved.ok) {
      if (resolved.reason === 'not-found') {
        return reply.code(404).send({ error: 'Asset not found' })
      }
      logRefusal(addonId, resolved.reason, assetPath)
      return reply.code(403).send({ error: 'Access denied' })
    }

    const { sha256 } = request.query
    const asset =
      sha256 === undefined
        ? readAddonAssetResponse(resolved.file, request.headers['if-none-match'])
        : await readPinnedAddonAssetResponse(resolved.file, sha256, deps.digests)
    for (const [name, value] of Object.entries(asset.headers)) reply.header(name, value)
    return reply.code(asset.status).send(asset.body)
  })
}
