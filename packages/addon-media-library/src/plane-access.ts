import type { IncomingMessage, ServerResponse } from 'node:http'
import { dataPlaneCallerOf, type IScopedLogger } from '@dominevo/types'
import type { PersonRule } from './visibility.js'

/** A plane handler as the hub calls it. */
export type PlaneHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

/**
 * A media plane's own handler: it serves `userId` and nobody else. The person is an argument, so a
 * plane cannot be wired without deciding who is asking.
 */
export type PersonPlaneHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  userId: string,
) => Promise<void>

export interface PlaneAccessDeps {
  /** What a person may see: hidden titles and age limit. It throws when that cannot be read. */
  readonly ruleFor: (userId: string) => Promise<PersonRule>
  readonly logger: IScopedLogger
}

const RETRY_AFTER_SECONDS = '5'

/**
 * Hand the request to `handler` for `userId`, once what they may see is known. When it cannot be
 * read nothing is served: 503 and a retry, the same for every id because it is asked before the
 * item is, so it says nothing about any title, and it is not the "no such title" a client would keep.
 */
export async function serveAs(
  deps: PlaneAccessDeps,
  handler: PersonPlaneHandler,
  req: IncomingMessage,
  res: ServerResponse,
  userId: string,
): Promise<void> {
  try {
    await deps.ruleFor(userId)
  } catch (error) {
    deps.logger.warn('media request refused: what this person may see cannot be read', {
      meta: {
        reason: 'access-unreadable',
        userId,
        error: error instanceof Error ? error.message : String(error),
      },
    })
    res.writeHead(503, { 'Content-Length': 0, 'Retry-After': RETRY_AFTER_SECONDS })
    res.end()
    return
  }
  await handler(req, res, userId)
}

/** A plane for signed-in people: a request the hub names no person for gets the 404 of a missing title. */
export function forPerson(deps: PlaneAccessDeps, handler: PersonPlaneHandler): PlaneHandler {
  return async (req, res) => {
    const caller = dataPlaneCallerOf(req)
    if (caller.kind !== 'person') {
      deps.logger.warn('media request refused: not a person', {
        meta: { reason: 'no-person', caller: caller.kind },
      })
      res.writeHead(404, { 'Content-Length': 0 })
      res.end()
      return
    }
    await serveAs(deps, handler, req, res, caller.userId)
  }
}
