import type { AppRouter } from '@dominevo/sdk'
import type { SystemTrpcClient } from '@dominevo/ui-library'
import { createTRPCClient, TRPCClientError, type TRPCLink } from '@trpc/client'
import { observable } from '@trpc/server/observable'

export type FakeErrorCode = 'FORBIDDEN' | 'INTERNAL_SERVER_ERROR'
const STATUS: Readonly<Record<FakeErrorCode, { readonly rpc: number; readonly http: number }>> = {
  FORBIDDEN: { rpc: -32003, http: 403 },
  INTERNAL_SERVER_ERROR: { rpc: -32603, http: 500 },
}

/** What a stand-in hub says to one call: a value, an error, or nothing ever. */
export type FakeAnswer =
  | { readonly kind: 'data'; readonly value: unknown }
  /** With a `code`, the hub answered it (FORBIDDEN…); without one, the call never got an answer. */
  | { readonly kind: 'error'; readonly message: string; readonly code?: FakeErrorCode }
  | { readonly kind: 'hang' }

export interface FakeCall {
  readonly path: string
  readonly input: unknown
  readonly mutation: boolean
}

function errorOf(message: string, code?: FakeErrorCode): TRPCClientError<AppRouter> {
  if (code === undefined) return TRPCClientError.from<AppRouter>(new Error(message))
  const { rpc, http } = STATUS[code]
  return TRPCClientError.from<AppRouter>({
    error: { message, code: rpc, data: { code, httpStatus: http } },
  })
}

/**
 * The one typed fake of the System tRPC client for specs and the shot harness:
 * every query and mutation is answered by `answer`, after `delayMs`; subscriptions
 * never emit. It is built on the real router type, so no call site casts it.
 */
export function fakeSystemClient(
  answer: (call: FakeCall) => FakeAnswer,
  delayMs = 0,
): SystemTrpcClient {
  const link: TRPCLink<AppRouter> =
    () =>
    ({ op }) =>
      observable((observer) => {
        if (op.type === 'subscription') return () => undefined
        const result = answer({ path: op.path, input: op.input, mutation: op.type === 'mutation' })
        if (result.kind === 'hang') return () => undefined
        const timer = setTimeout(() => {
          if (result.kind === 'error') {
            observer.error(errorOf(result.message, result.code))
            return
          }
          observer.next({ result: { type: 'data', data: result.value } })
          observer.complete()
        }, delayMs)
        return () => clearTimeout(timer)
      })
  return createTRPCClient<AppRouter>({ links: [link] })
}
