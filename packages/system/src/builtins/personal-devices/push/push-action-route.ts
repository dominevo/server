import {
  type IAddonHttpRoute,
  type IScopedLogger,
  type NcPushActionInput,
  type NcPushActionRefusal,
  type NcPushActionResult,
  PushActionTypeSchema,
} from '@dominevo/types'
import { z } from 'zod'
import { verifyPushActionToken } from './push-action-token.js'

/** The addon route prefix is `/addon/<id>`; the phone posts `<base>/addon/<id>/action`. */
export const PUSH_ACTION_ROUTE_PATH = '/action'

const PushActionBodySchema = z.object({
  n: z.string().min(1),
  k: z.string().min(1),
  t: z.string().min(1),
  v: z.number().optional(),
})

/** What the route needs of the hub. */
export interface PushActionRoutePorts {
  readonly logger: IScopedLogger
  readonly now: () => number
  /** The HMAC key, or null when the keychain cannot serve it right now. */
  key(): Promise<string | null>
  /** The registered owner of a phone; null when the phone is gone. */
  ownerOf(deviceId: number): Promise<string | null>
  /** The notification centre runs the action. */
  apply(input: NcPushActionInput): Promise<NcPushActionResult>
}

/**
 * `POST /action`, public: the signed capability `k` is the authority. Answers 200 `{ok}` or
 * `{ok:false, reason}` for everything a person can cause; 400 for a body that is not the
 * contract, 401 for a token that does not verify. A type the hub does not serve is refused
 * `not-allowed`, never 404, so a phone can send a type before the hub learns it.
 */
export function pushActionRoutes(ports: PushActionRoutePorts): readonly IAddonHttpRoute[] {
  const { logger } = ports
  return [
    {
      method: 'POST',
      path: PUSH_ACTION_ROUTE_PATH,
      access: 'public',
      rateLimit: 'auth',
      description: 'A typed action of a delivered notification (snooze, delete), by capability.',
      handler: async (request, reply) => {
        reply.header('cache-control', 'no-store').type('application/json')
        const refuse = (reason: NcPushActionRefusal, deviceId?: number, detail?: string): void => {
          logger.info('personal device push action refused', {
            ...(deviceId === undefined ? {} : { tags: { deviceId } }),
            meta: { reason, ...(detail === undefined ? {} : { detail }) },
          })
          reply.code(200).send({ ok: false, reason })
        }
        const body = PushActionBodySchema.safeParse(request.body)
        if (!body.success) {
          logger.debug('personal device push action: malformed body')
          reply.code(400).send({ error: 'bad-request' })
          return
        }
        const { n, k, t, v } = body.data
        const key = await ports.key()
        if (key === null) {
          logger.warn('personal device push action: the signing key is unavailable')
          reply.code(401).send({ error: 'unauthorized' })
          return
        }
        const checked = verifyPushActionToken(key, n, k, Math.floor(ports.now() / 1000))
        if (!checked.ok && checked.reason !== 'expired') {
          logger.info('personal device push action: bad capability', {
            meta: { reason: checked.reason },
          })
          reply.code(401).send({ error: 'unauthorized' })
          return
        }
        if (!checked.ok) {
          // An expired token still names its phone, but only a verified one is trusted: say so
          // without a device tag rather than trust an unverified field.
          refuse('expired')
          return
        }
        const { userId, deviceId } = checked.claims
        const type = PushActionTypeSchema.safeParse(t)
        if (!type.success || type.data === 'OPEN_NOTIFICATION') {
          refuse('not-allowed', deviceId, 'unsupported-type')
          return
        }
        if ((await ports.ownerOf(deviceId)) !== userId) {
          refuse('not-allowed', deviceId, 'phone-not-owned')
          return
        }
        let result: NcPushActionResult
        try {
          result = await ports.apply({
            n,
            userId,
            type: type.data,
            ...(v === undefined ? {} : { value: v }),
          })
        } catch (err: unknown) {
          logger.warn('personal device push action failed in the notification centre', {
            tags: { deviceId },
            meta: { type: type.data, error: err instanceof Error ? err.message : String(err) },
          })
          reply.code(500).send({ error: 'failed' })
          return
        }
        if (!result.ok) {
          refuse(result.reason, deviceId, type.data)
          return
        }
        logger.info('personal device push action applied', {
          tags: { deviceId },
          meta: { type: type.data },
        })
        // A silence answers the windows it opened, so the app can take exactly those back.
        reply.code(200).send(result)
      },
    },
  ]
}
