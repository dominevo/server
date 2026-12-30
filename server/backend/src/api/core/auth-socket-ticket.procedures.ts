/**
 * `auth.mintSocketTicket({ addonId, prefix })` — the ticket a web client off
 * the hub's origin opens an addon data-plane WebSocket with (planning#1247).
 *
 * It asks the question the upgrade asks, through the same function
 * (`authorizeAddonBearer`): the route must exist and declare `websocket: true`,
 * and the caller must pass its `access`, share and feature check. Only then
 * does the store mint a one-shot ticket bound to the caller and that route.
 * Generic for any addon socket route; nothing here names an addon.
 *
 * `auth.openMediaChannel({ addonId, prefix, ticket, offer })` spends such a ticket on a WebRTC data
 * channel to the same plane, for an address where an encrypted socket cannot open (planning#1368).
 * Every check is the door's (`media-channel-door.ts`); here its refusals get their codes.
 */
import type { DataPlaneRegistry } from '@dominevo/server/system'
import { type IScopedLogger, MEDIA_CHANNEL_OFFER_MAX_CHARS } from '@dominevo/types'
import { z } from 'zod'
import { authorizeAddonBearer, planeTarget } from '../../auth/addon-route-auth.js'
import type { Principal } from '../../auth/credential-verifier.js'
import type { SocketTicketStore } from '../../auth/socket-ticket-store.js'
import type { MediaChannelDoor, MediaChannelRefusal } from '../data-plane/media-channel-door.js'
import type { AuthenticatedAgent } from '../trpc/trpc.context.js'
import { protectedProcedure } from '../trpc/trpc.middleware.js'
import { trpcUserError } from '../trpc/user-error.js'

export interface SocketTicketProcedureDeps {
  readonly tickets: SocketTicketStore | null
  readonly registry: Pick<DataPlaneRegistry, 'match'> | null
  readonly logger?: IScopedLogger
  /** `null`: this hub opens no data channel. */
  readonly mediaChannel?: MediaChannelDoor | null
}

const MintSocketTicketInput = z.object({
  addonId: z.string().min(1).max(200),
  prefix: z.string().min(1).max(200),
})

const MintSocketTicketOutput = z.object({
  ticket: z.string(),
  /** Epoch milliseconds. */
  expiresAt: z.number(),
})

const OpenMediaChannelInput = MintSocketTicketInput.extend({
  ticket: z.string().min(1).max(200),
  /** The SDP offer of one data channel. Its addresses are not read. */
  offer: z.string().min(1).max(MEDIA_CHANNEL_OFFER_MAX_CHARS),
})

const OpenMediaChannelOutput = z.object({
  /** The SDP answer, with every address of the hub in it: no candidate follows. */
  answer: z.string(),
})

interface RefusalText {
  readonly trpc:
    | 'BAD_REQUEST'
    | 'FORBIDDEN'
    | 'NOT_FOUND'
    | 'TOO_MANY_REQUESTS'
    | 'SERVICE_UNAVAILABLE'
  readonly code: string
  readonly text: string
}

/** Never `UNAUTHORIZED`: the caller is signed in, and a client may sign out on it. */
const CHANNEL_REFUSALS: Readonly<Record<MediaChannelRefusal, RefusalText>> = {
  address: {
    trpc: 'FORBIDDEN',
    code: 'auth.media-channel-address',
    text: 'This connection is only offered at home and on the mesh network',
  },
  'not-offered': {
    trpc: 'NOT_FOUND',
    code: 'auth.media-channel-not-offered',
    text: 'This connection is not offered here',
  },
  ticket: {
    trpc: 'BAD_REQUEST',
    code: 'auth.media-channel-ticket',
    text: 'The ticket is not valid any more',
  },
  offer: {
    trpc: 'BAD_REQUEST',
    code: 'auth.media-channel-offer',
    text: 'The offer is not one of a data channel',
  },
  refused: {
    trpc: 'FORBIDDEN',
    code: 'auth.media-channel-refused',
    text: 'This session may not open that connection',
  },
  busy: {
    trpc: 'TOO_MANY_REQUESTS',
    code: 'auth.media-channel-busy',
    text: 'There are too many connections open',
  },
  unavailable: {
    trpc: 'SERVICE_UNAVAILABLE',
    code: 'auth.media-channel-unavailable',
    text: 'The connection cannot be opened now',
  },
}

function channelRefusal(reason: MediaChannelRefusal): ReturnType<typeof trpcUserError> {
  const { trpc, code, text } = CHANNEL_REFUSALS[reason]
  return trpcUserError(trpc, code, undefined, text)
}

/** The caller as the upgrade's verifier would have seen it; `null` when the request carries no credential row. */
function principalOfAgent(user: AuthenticatedAgent): Principal | null {
  if (user.credentialId === undefined || user.auditTag === undefined) return null
  return {
    subjectId: user.id,
    username: user.username,
    scopes: user.scopes ?? [],
    isAdmin: user.isAdmin,
    credentialId: user.credentialId,
    auditTag: user.auditTag,
    interactive: user.interactive === true,
    userDelegated: user.userDelegated === true,
    ...(user.sessionId !== undefined ? { sessionId: user.sessionId } : {}),
    ...(user.deviceBinding !== undefined ? { deviceBinding: user.deviceBinding } : {}),
    ...(user.liveViewTokenId !== undefined ? { liveViewTokenId: user.liveViewTokenId } : {}),
    ...(user.liveViewExpiresAt !== undefined ? { liveViewExpiresAt: user.liveViewExpiresAt } : {}),
    ...(user.liveViewGrantRef !== undefined ? { liveViewGrantRef: user.liveViewGrantRef } : {}),
  }
}

export function createSocketTicketProcedures(deps: SocketTicketProcedureDeps) {
  return {
    /** A 30-second, single-use ticket for one addon socket route. Shown once; never log it. */
    mintSocketTicket: protectedProcedure
      .input(MintSocketTicketInput)
      .output(MintSocketTicketOutput)
      .mutation(async ({ ctx, input }) => {
        if (deps.tickets === null || deps.registry === null) {
          throw trpcUserError(
            'NOT_FOUND',
            'auth.socket-ticket-not-offered',
            undefined,
            'Socket tickets are not offered here',
          )
        }
        const match = deps.registry.match(input.addonId, input.prefix)
        if (match === null || match.endpoint.websocket !== true) {
          throw trpcUserError(
            'NOT_FOUND',
            'auth.socket-ticket-no-route',
            undefined,
            'No websocket route for this addon and prefix',
          )
        }
        const { endpoint } = match
        const principal = principalOfAgent(ctx.user)
        if (principal === null) {
          throw trpcUserError(
            'FORBIDDEN',
            'auth.socket-ticket-credential',
            undefined,
            'This credential cannot mint a socket ticket',
          )
        }
        // A live view of one camera has a ticket for the media plane, and for no other socket.
        if (principal.liveViewTokenId !== undefined && endpoint.mediaReach !== true) {
          throw trpcUserError(
            'FORBIDDEN',
            'auth.socket-ticket-refused',
            undefined,
            'This live view does not open that socket',
          )
        }
        if (endpoint.access !== 'public') {
          const auth = await authorizeAddonBearer({
            bearer: 'socket-ticket-mint',
            verifier: { verify: async () => principal, refusalOf: async () => null },
            target: planeTarget(input.addonId, 'GET', { ...endpoint, access: endpoint.access }),
            logger: deps.logger ?? { warn: () => {} },
          })
          if (!auth.ok) {
            // Never `UNAUTHORIZED`: the caller is signed in, and a client may sign out on it.
            throw trpcUserError('FORBIDDEN', 'auth.socket-ticket-refused', undefined, auth.error)
          }
        }
        return deps.tickets.mint(principal, { addonId: input.addonId, prefix: endpoint.prefix })
      }),

    /** Spends a ticket of the caller on a data channel, at home or on the mesh. */
    openMediaChannel: protectedProcedure
      .input(OpenMediaChannelInput)
      .output(OpenMediaChannelOutput)
      .mutation(async ({ ctx, input, signal }) => {
        if (!deps.mediaChannel) throw channelRefusal('not-offered')
        const principal = principalOfAgent(ctx.user)
        if (principal === null) throw channelRefusal('refused')
        const opened = await deps.mediaChannel({
          ...input,
          principal,
          request: ctx.req,
          ...(signal !== undefined ? { signal } : {}),
        })
        if (!opened.ok) throw channelRefusal(opened.reason)
        return { answer: opened.answer }
      }),
  }
}
