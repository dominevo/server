/**
 * A slow tRPC call on the hub left no line, so a slow hub was indistinguishable
 * from a slow network. This writes exactly one line for calls over the bound,
 * never carrying the input itself — it can hold a secret.
 */

import { trpcErrorDeviceTags } from './trpc-error-device-tags.js'
import type { TrpcErrorDeviceTags } from './trpc-error-device-tags.js'

export const SLOW_CALL_MS = 2_000

export interface SlowCallContext {
  readonly tags?: TrpcErrorDeviceTags
  readonly meta?: Record<string, unknown>
}

export interface SlowCallLogger {
  info(message: string, context?: SlowCallContext): void
}

export interface SlowCall {
  readonly path: string
  readonly type: 'query' | 'mutation' | 'subscription'
  readonly durationMs: number
  readonly ok: boolean
  readonly readInput: () => Promise<unknown>
}

// Tags for the line; empty when reading the input fails — the slow fact is
// more valuable than the tag, and the failure must not swallow the line.
async function deviceTags(call: SlowCall): Promise<TrpcErrorDeviceTags> {
  try {
    return trpcErrorDeviceTags(call.path, await call.readInput())
  } catch {
    return {}
  }
}

export async function logSlowCall(
  logger: SlowCallLogger | null | undefined,
  call: SlowCall,
): Promise<void> {
  // Subscriptions are long-lived by design, so their duration says nothing.
  if (logger == null || call.type === 'subscription' || call.durationMs < SLOW_CALL_MS) return
  logger.info('slow call', {
    tags: await deviceTags(call),
    meta: {
      path: call.path,
      type: call.type,
      durationMs: Math.round(call.durationMs),
      ok: call.ok,
    },
  })
}
