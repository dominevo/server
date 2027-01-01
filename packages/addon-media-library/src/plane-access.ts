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

export interface PersonPlaneDeps extends PlaneAccessDeps {
  /** An enabled account that holds the Media right; throws when that cannot be read. */
  readonly mayUseMedia: (userId: string) => Promise<boolean>
}

function refuse(res: ServerResponse, status: number, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Length': 0, ...extra })
  res.end()
}

/**
 * A plane for signed-in people. A request the hub names no person for, and one of a person who may
 * not use Media, get the 404 of a missing title: the right is asked on every request, before any
 * item is, so an address kept from earlier opens nothing once the right is gone. When the right
 * cannot be read nothing is served: 503 and a retry.
 */
export function forPerson(deps: PersonPlaneDeps, handler: PersonPlaneHandler): PlaneHandler {
  return async (req, res) => {
    const caller = dataPlaneCallerOf(req)
    if (caller.kind !== 'person') {
      deps.logger.warn('media request refused: not a person', {
        meta: { reason: 'no-person', caller: caller.kind },
      })
      return refuse(res, 404)
    }
    const { userId } = caller
    let allowed: boolean
    try {
      allowed = await deps.mayUseMedia(userId)
    } catch (error) {
      deps.logger.warn('media request refused: whether this person may use Media cannot be read', {
        meta: {
          reason: 'rights-unreadable',
          userId,
          error: error instanceof Error ? error.message : String(error),
        },
      })
      return refuse(res, 503, { 'Retry-After': RETRY_AFTER_SECONDS })
    }
    if (!allowed) {
      deps.logger.info('media request refused: this person may not use Media', {
        meta: { reason: 'not-allowed', userId },
      })
      return refuse(res, 404)
    }
    await serveAs(deps, handler, req, res, userId)
  }
}

/** What decides whether a body being sent goes on. */
export interface StillServedDeps {
  /** An enabled account that holds the Media right; throws when that cannot be read. */
  readonly mayUseMedia: (userId: string) => Promise<boolean>
  /** Whether the title was hidden from the person since the response started; throws when that cannot be read. */
  readonly becameHidden: (itemId: string, userId: string) => Promise<boolean>
}

/**
 * Whether a response that is being sent must stop: its person may not use Media any more, or the
 * title is out of their reach now. One request can carry a whole film, so both are asked again.
 */
export function noLongerServed(
  deps: StillServedDeps,
): (itemId: string, userId: string) => Promise<boolean> {
  return async (itemId, userId) =>
    !(await deps.mayUseMedia(userId)) || (await deps.becameHidden(itemId, userId))
}
