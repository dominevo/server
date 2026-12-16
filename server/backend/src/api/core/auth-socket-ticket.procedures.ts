/**
 * `auth.mintSocketTicket({ addonId, prefix })` — the ticket a web client off
 * the hub's origin opens an addon data-plane WebSocket with (planning#1247).
 *
 * It asks the question the upgrade asks, through the same function
 * (`authorizeAddonBearer`): the route must exist and declare `websocket: true`,
 * and the caller must pass its `access`, share and feature check. Only then
 * does the store mint a one-shot ticket bound to the caller and that route.
 * Generic for any addon socket route; nothing here names an addon.
 */
import type { DataPlaneRegistry } from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import { authorizeAddonBearer } from '../../auth/addon-route-auth.js'
import type { Principal } from '../../auth/credential-verifier.js'
import type { SocketTicketStore } from '../../auth/socket-ticket-store.js'
import type { AuthenticatedAgent } from '../trpc/trpc.context.js'
import { protectedProcedure } from '../trpc/trpc.middleware.js'
import { trpcUserError } from '../trpc/user-error.js'

export interface SocketTicketProcedureDeps {
  readonly tickets: SocketTicketStore | null
  readonly registry: Pick<DataPlaneRegistry, 'match'> | null
  readonly logger?: IScopedLogger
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
        if (endpoint.access !== 'public') {
          const auth = await authorizeAddonBearer({
            bearer: 'socket-ticket-mint',
            verifier: { verify: async () => principal, refusalOf: async () => null },
            target: {
              addonId: input.addonId,
              method: 'GET',
              access: endpoint.access,
              share: endpoint.share ?? [],
              ...(endpoint.feature !== undefined ? { feature: endpoint.feature } : {}),
            },
            logger: deps.logger ?? { warn: () => {} },
          })
          if (!auth.ok) {
            throw trpcUserError(
              auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
              'auth.socket-ticket-refused',
              undefined,
              auth.error,
            )
          }
        }
        return deps.tickets.mint(principal, { addonId: input.addonId, prefix: endpoint.prefix })
      }),
  }
}
