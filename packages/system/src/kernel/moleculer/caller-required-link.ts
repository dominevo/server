/**
 * The addon side of `caller: 'required'` (planning#1148).
 *
 * A method declared `caller: 'required'` reads `input.caller`, which only the hub tRPC router
 * supplies (derived from the authenticated session). A call an ADDON makes through `ctx.api`
 * holds no session, so it arrived with no caller and the provider crashed on `caller.userId`
 * deep inside — a TypeError that names neither the method nor the caller.
 *
 * Every addon-originated call, whatever its transport (a co-located provider, the UDS parent,
 * the Moleculer broker), starts in the addon's own link chain, so this link goes first in it
 * and refuses the call by name before any provider runs. It never invents an identity for the
 * addon. A method that serves a missing caller as the system's own opts out with
 * `systemCaller: true` on the cap and is not in the generated table.
 *
 * It also refuses a capability that only its door on the hub asks, a provider of the same process
 * included. A caller an addon states itself is refused by its parent (`child-call-refusal.ts`).
 */
import { doorOnlyRefusal, isCallerRequiredMethodName } from '@dominevo/types/addon'
import { TRPCClientError, type TRPCLink } from '@trpc/client'
import type { AnyRouter } from '@trpc/server'
import { observable } from '@trpc/server/observable'

/** The named refusal: a caller-required method reached without a caller. */
export class CallerRequiredError extends Error {
  readonly reason = 'caller-required'
  constructor(
    readonly capName: string,
    readonly method: string,
    readonly addonId: string,
  ) {
    super(
      `method ${capName}.${method} needs a user session; it was called without a caller from addon ${addonId}`,
    )
    this.name = 'CallerRequiredError'
  }
}

/** The slice of the addon's scoped logger the link writes to. */
export interface CallerRequiredLogger {
  warn(message: string, extras: { readonly tags: { readonly addonId: string } }): void
}

export interface CallerRequiredLinkOptions {
  readonly addonId: string
  /** A getter: the addon's logger may be built after the link chain. */
  readonly logger: () => CallerRequiredLogger
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}

/** The shape the router states, for a call inside the hub process: a non-empty `userId` and a boolean `isAdmin`. */
function hasCaller(input: unknown): boolean {
  if (input === null || typeof input !== 'object') return false
  const caller: unknown = Reflect.get(input, 'caller')
  if (caller === null || typeof caller !== 'object') return false
  const userId: unknown = Reflect.get(caller, 'userId')
  const isAdmin: unknown = Reflect.get(caller, 'isAdmin')
  return typeof userId === 'string' && userId.length > 0 && typeof isAdmin === 'boolean'
}

export function callerRequiredLink<TRouter extends AnyRouter>(
  options: CallerRequiredLinkOptions,
): TRPCLink<TRouter> {
  return () =>
    ({ op, next }) => {
      const dot = op.path.indexOf('.')
      if (dot < 0) return next(op)
      const capName = kebab(op.path.slice(0, dot))
      const method = op.path.slice(dot + 1)
      const doorOnly = doorOnlyRefusal(capName, method)
      const isRefused =
        doorOnly !== null || (isCallerRequiredMethodName(capName, method) && !hasCaller(op.input))
      if (!isRefused) return next(op)
      const refusal =
        doorOnly === null
          ? new CallerRequiredError(capName, method, options.addonId)
          : new Error(doorOnly)
      options.logger().warn(`refused ${capName}.${method}: ${refusal.message}`, {
        tags: { addonId: options.addonId },
      })
      return observable((observer) => {
        observer.error(TRPCClientError.from(refusal))
        return () => {}
      })
    }
}
