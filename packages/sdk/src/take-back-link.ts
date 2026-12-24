/**
 * Makes the `signal` of a call work over the socket. `wsLink` accepts one and ignores it: a call made
 * while the hub is away waits in its queue and is delivered when the hub is back, however late.
 * Aborting the signal rejects the call and, when it was not delivered yet, removes it from the queue.
 * A call without a signal passes through unchanged.
 */
import { TRPCClientError, type TRPCLink } from '@trpc/client'
import type { AnyRouter } from '@trpc/server'
import { observable } from '@trpc/server/observable'

export function takeBackLink<TRouter extends AnyRouter>(): TRPCLink<TRouter> {
  return () =>
    ({ op, next }) => {
      const { signal } = op
      if (!signal) return next(op)
      return observable((observer) => {
        const refuse = (): void =>
          observer.error(TRPCClientError.from(new Error('The call was taken back')))
        if (signal.aborted) {
          refuse()
          return undefined
        }
        const sent = next(op).subscribe(observer)
        const takeBack = (): void => {
          refuse()
          sent.unsubscribe()
        }
        signal.addEventListener('abort', takeBack, { once: true })
        return () => {
          signal.removeEventListener('abort', takeBack)
          sent.unsubscribe()
        }
      })
    }
}
