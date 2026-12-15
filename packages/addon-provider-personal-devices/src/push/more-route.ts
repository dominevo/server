import type { IAddonHttpRoute, IScopedLogger } from '@dominevo/types'
import type { MoreStore } from './more-store.js'

/** The addon route prefix is `/addon/<id>`; the phone fetches `<base>/addon/<id>/more/<ref>`. */
export const MORE_ROUTE_BASE = '/more'
export const MORE_ROUTE_PATH = `${MORE_ROUTE_BASE}/:ref`

/**
 * `GET /more/:ref`, public: the unguessable one-shot ref is the capability, and the body is
 * ciphertext only the registered phone can open. 200 `{ e }` once, then 404 (unknown, expired,
 * already served — the phone shows the trimmed push).
 */
export function moreRoutes(store: MoreStore, logger: IScopedLogger): readonly IAddonHttpRoute[] {
  return [
    {
      method: 'GET',
      path: MORE_ROUTE_PATH,
      access: 'public',
      rateLimit: 'auth',
      description: 'One-shot fetch of the full notification a trimmed push left out (sealed).',
      handler: async (request, reply) => {
        const taken = store.take(request.params.ref ?? '')
        reply.header('cache-control', 'no-store')
        if (taken.kind === 'miss') {
          const miss = taken.reason === 'unknown' ? logger.debug : logger.info
          miss.call(logger, 'personal device push: full content fetch missed', {
            ...(taken.deviceId === undefined ? {} : { tags: { deviceId: taken.deviceId } }),
            meta: { reason: taken.reason },
          })
          reply.code(404).type('application/json').send({ error: 'not-found' })
          return
        }
        logger.info('personal device push: full content fetched', {
          tags: { deviceId: taken.deviceId },
        })
        reply.code(200).type('application/json').send({ e: taken.sealed })
      },
    },
  ]
}
