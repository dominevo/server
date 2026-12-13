/**
 * Turns call descriptors into tRPC mutations: `{ cap: 'device-manager', method }` is
 * `client.deviceManager[method].mutate(input)`. The lookup is by name on purpose (a
 * descriptor is data), so the client is `unknown` here and each step is narrowed.
 */
import type { CapCall, CapCallResults, ExecuteCalls } from './cap-call'

/** A tRPC client is a callable proxy: an object or a function, never a plain record check. */
function isIndexable(value: unknown): value is Readonly<Record<string, unknown>> {
  return (typeof value === 'object' || typeof value === 'function') && value !== null
}

/** `device-manager` -> `deviceManager`, the router key of a capability name. */
export function routerKeyOf(cap: string): string {
  return cap.replace(/-([a-z0-9])/g, (_, ch: string) => ch.toUpperCase())
}

async function runCall(client: unknown, call: CapCall): Promise<unknown> {
  const router = isIndexable(client) ? client[routerKeyOf(call.cap)] : undefined
  const procedure = isIndexable(router) ? router[call.method] : undefined
  const mutate = isIndexable(procedure) ? procedure['mutate'] : undefined
  if (typeof mutate !== 'function') {
    throw new Error(`no mutation ${routerKeyOf(call.cap)}.${call.method} on the client`)
  }
  // Called as is, never through `.call`: on a tRPC proxy that would extend the path.
  return await Reflect.apply(mutate, procedure, [call.input])
}

/** Runs calls one after the other and reports each outcome; a failed call never rejects the batch. */
export function createCapCallExecutor(client: unknown): ExecuteCalls {
  return async (calls): Promise<CapCallResults> => {
    const results: PromiseSettledResult<unknown>[] = []
    for (const call of calls) {
      try {
        results.push({ status: 'fulfilled', value: await runCall(client, call) })
      } catch (reason) {
        results.push({ status: 'rejected', reason })
      }
    }
    return results
  }
}
