/**
 * POST /api/notify — an outside sender posts into a notifier group (planning#1259 S2.5).
 *
 * Flat JSON: `{ "groupId", "title"?, "body", "priority"?, "clickUrl"?, "imageUrl"?, "blocks"? }` with a
 * Bearer token (`blocks` are drawn in the app, and `body` may then be left out), or `{ "magicCode", ... }` with no credential at all. Both ways end in
 * `notification-groups.post`; this route decides only WHO may ask.
 *
 *  - A Bearer goes through the ONE verifier and the ONE matcher (`authorize`, D892, D1118) on the
 *    procedure `notificationGroups.post`, so a token holds the right by its scopes and nothing else
 *    (an unscoped token is refused 403). The provider is then handed that decision as the caller.
 *  - A magic code is a public route: it is charged to the public-plane failure bucket per client
 *    address (`PUBLIC_PLANE_FAILURE_RATE`, the 61st failure in a minute is refused 429 before the
 *    code is even looked at). The code is resolved by the provider, never here.
 *
 * Every refusal is logged with its reason and the client address; the token and the code are never
 * logged, and never echoed in an answer.
 */
import { authorize } from '@dominevo/server/system'
import {
  type CapCaller,
  GROUP_MAGIC_CODE_CALLER_ID,
  type GroupMessage,
  GroupMessageFieldsSchema,
  groupMessageSpeaks,
  type GroupPostVia,
  type INotificationGroupsProvider,
  type IScopedLogger,
  readErrorI18n,
} from '@dominevo/types'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { guardPublicPlane } from '../auth/addon-route-auth.js'
import type { RateLimiter } from '../auth/auth-rate-limit.js'
import type { CredentialVerifier } from '../auth/credential-verifier.js'

export const NOTIFY_PATH = '/api/notify'
/** The plane name the failure bucket is keyed by. */
const NOTIFY_PLANE = 'notify'

const NotifyBodySchema = GroupMessageFieldsSchema.extend({
  /** May be left out beside `blocks`: the hub then says them as text. */
  body: GroupMessageFieldsSchema.shape.body.optional(),
  groupId: z.string().min(1).max(256).optional(),
  magicCode: z.string().min(1).max(256).optional(),
}).refine(groupMessageSpeaks)

export interface NotifyRouteOptions {
  readonly verifier: CredentialVerifier
  /** The `notification-groups` provider, or null while core-notifier is not up. */
  readonly groups: () => INotificationGroupsProvider | null
  /** The public-plane failure bucket (`PUBLIC_PLANE_FAILURE_RATE`). */
  readonly limiter: RateLimiter
  /** The real client address, or null when none can be told. */
  readonly clientOf: (request: unknown) => string | null
  readonly logger: Pick<IScopedLogger, 'warn' | 'info'>
}

interface Refusal {
  readonly status: 400 | 401 | 403 | 404 | 422 | 429 | 503
  readonly error: string
  readonly retryAfter?: number
}

function refusalOf(err: unknown): Refusal {
  const i18n = readErrorI18n(err)
  switch (i18n?.code) {
    case 'notification-group.bad-code':
      return { status: 401, error: 'Invalid magic code' }
    case 'notification-group.not-found':
      return { status: 404, error: 'Group not found' }
    case 'notification-group.not-allowed':
      return { status: 403, error: 'Not allowed' }
    case 'notification-group.image-refused':
      return { status: 422, error: 'The image was not accepted; nothing was posted' }
    // The reason and the place are the sender's own input: they are told, so it can be corrected.
    case 'notification-group.blocks-refused':
    case 'notification-group.content-and-blocks':
      return { status: 422, error: err instanceof Error ? err.message : 'Blocks not accepted' }
    case 'notification-group.rate-limited': {
      const retryAfter = i18n.params?.['retryAfter']
      return {
        status: 429,
        error: 'Too many messages',
        ...(typeof retryAfter === 'number' ? { retryAfter } : {}),
      }
    }
    default:
      throw err
  }
}

export function registerNotifyRoute(fastify: FastifyInstance, options: NotifyRouteOptions): void {
  const { verifier, logger } = options

  fastify.post(NOTIFY_PATH, async (request, reply) => {
    const client = options.clientOf(request)
    const where = client ?? '(unidentified)'
    const refuse = (refusal: Refusal, reason: string) => {
      logger.warn('notify route refused a post', {
        meta: { status: refusal.status, reason, ip: where },
      })
      reply.status(refusal.status).header('cache-control', 'no-store')
      if (refusal.retryAfter !== undefined) reply.header('retry-after', String(refusal.retryAfter))
      return reply.send({ error: refusal.error })
    }

    // The failure bucket: a client that already failed 60 times this minute is turned away first.
    const spent = guardPublicPlane({
      access: 'public',
      limiter: options.limiter,
      plane: NOTIFY_PLANE,
      client,
      response: reply.raw,
    })
    if (spent !== null) {
      return refuse(
        { status: 429, error: 'Too many requests', retryAfter: spent.retryAfterSeconds },
        'failure-bucket-spent',
      )
    }

    const parsed = NotifyBodySchema.safeParse(request.body)
    if (!parsed.success) return refuse({ status: 400, error: 'Invalid body' }, 'invalid-body')
    const { groupId, magicCode, body = '', ...rest } = parsed.data
    const message: GroupMessage = { ...rest, body }
    const bearer = request.headers.authorization
    if ((groupId === undefined) === (magicCode === undefined)) {
      return refuse({ status: 400, error: 'Send groupId or magicCode, not both' }, 'invalid-target')
    }

    const provider = options.groups()
    if (provider === null) {
      return refuse({ status: 503, error: 'Notification groups are not available' }, 'no-provider')
    }

    let caller: CapCaller
    let via: GroupPostVia
    if (magicCode !== undefined) {
      if (bearer !== undefined) {
        return refuse({ status: 400, error: 'Send a token or a magic code, not both' }, 'both')
      }
      caller = { userId: GROUP_MAGIC_CODE_CALLER_ID, isAdmin: false }
      via = 'magic-code'
    } else {
      if (bearer === undefined)
        return refuse({ status: 401, error: 'Unauthorized' }, 'no-credential')
      const principal = await verifier.verify(bearer.replace(/^Bearer /i, ''))
      if (principal === null) return refuse({ status: 401, error: 'Invalid token' }, 'bad-token')
      const verdict = authorize(principal, {
        kind: 'procedure',
        path: 'notificationGroups.post',
        input: { groupId, message },
      })
      if (!verdict.ok) {
        return refuse(
          { status: 403, error: 'This token may not post to groups' },
          `not-permitted:${principal.auditTag}:${principal.credentialId}`,
        )
      }
      // `authorize` judged that the credential may call this procedure; WHICH groups it posts to is
      // the provider's gate (an administrator, or the group's owner), so the caller is exactly
      // what the credential is (the tRPC context reads it the same way, planning#1259 S2.6): a token
      // holding the whole scope is an administrator, a narrower one is its user and no more.
      caller = { userId: principal.subjectId, isAdmin: principal.isAdmin, viaToken: true }
      via = 'token'
    }

    try {
      const summary = await provider.post({
        ...(groupId !== undefined ? { groupId } : {}),
        ...(magicCode !== undefined ? { magicCode } : {}),
        message,
        caller,
      })
      logger.info('notify route accepted a post', {
        meta: { via, groupId: groupId ?? null, ip: where, ...summary },
      })
      return reply.status(200).header('cache-control', 'no-store').send(summary)
    } catch (err: unknown) {
      const refusal = refusalOf(err)
      return refuse(refusal, readErrorI18n(err)?.code ?? 'refused')
    }
  })
}
