import { type AddonHttpRequest, CLIENT_KEY_HEADER, isHubOwnedRequestHeader } from '@dominevo/types'
import type { AddonRouteCaller } from '../../auth/addon-route-auth.js'

/** What the hub's addon catch-all knows when it hands a request to a route handler. */
export interface AddonRouteRequestInput {
  readonly params: Record<string, string>
  readonly query: Record<string, string>
  readonly body: unknown
  readonly headers: Record<string, string>
  /** What the hub limits this client by (`auth/client-address.ts`); `null` when there is no address. */
  readonly clientKey?: string | null
  /** The instance the route registry resolved; set only for a per-instance route. */
  readonly instanceId: string | undefined
  /** The verified caller; absent on a public route. */
  readonly caller?: AddonRouteCaller
}

/**
 * The request an addon route handler receives. One builder for the public and
 * the authenticated branch of the catch-all, so the instance the registry
 * resolved reaches the handler on both. The verified caller travels in `user`; a
 * caller header is the hub's alone to write, so the client's copy is dropped.
 */
export function buildAddonRouteRequest(input: AddonRouteRequestInput): AddonHttpRequest {
  return {
    params: input.params,
    query: input.query,
    body: input.body,
    headers: {
      ...Object.fromEntries(
        Object.entries(input.headers).filter(([name]) => !isHubOwnedRequestHeader(name)),
      ),
      ...(typeof input.clientKey === 'string' ? { [CLIENT_KEY_HEADER]: input.clientKey } : {}),
    },
    ...(input.instanceId !== undefined ? { instanceId: input.instanceId } : {}),
    ...input.caller,
  }
}
