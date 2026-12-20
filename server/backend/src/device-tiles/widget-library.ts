/**
 * The hub-wide widget library (planning#1388): designs users shared with the system, kept in
 * the `widget-library` records kind of owner `device-tiles`. The library stores data only; a
 * recipient imports an entry as a copy and reads its values with its own credential.
 */
import {
  WIDGET_LIBRARY_MAX,
  widgetDesignBoundsViolation,
  type IScopedLogger,
  type RecordKindHandle,
  type SharedWidgetDesign,
  type WidgetDesign,
  type WidgetLibraryListResult,
  type WidgetLibraryRefusal,
  type WidgetLibraryResult,
} from '@dominevo/types'
import { randomUUID } from 'node:crypto'

/** The caller as the library judges it. */
export interface LibraryActor {
  readonly userId: string
  readonly name: string
  readonly isAdmin: boolean
}

export interface WidgetLibraryDeps {
  /** Resolved per call; `null` = the records are not bound yet. */
  readonly kind: () => RecordKindHandle<SharedWidgetDesign> | null
  readonly logger: IScopedLogger
  readonly now?: () => number
}

export interface WidgetLibrary {
  list(): Promise<WidgetLibraryListResult>
  publish(
    actor: LibraryActor,
    design: WidgetDesign,
    replaceId?: string,
  ): Promise<WidgetLibraryResult>
  unpublish(actor: LibraryActor, id: string): Promise<WidgetLibraryResult>
}

const refused = (reason: WidgetLibraryRefusal): WidgetLibraryResult => ({
  status: 'refused',
  reason,
})

export function createWidgetLibrary(deps: WidgetLibraryDeps): WidgetLibrary {
  const now = deps.now ?? Date.now
  // Publishes and unpublishes run one at a time: the bound is checked against a count, so two
  // concurrent publishes at max - 1 must not both pass it.
  let tail: Promise<unknown> = Promise.resolve()
  const serialised = <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(work, work)
    tail = run.catch(() => undefined)
    return run
  }

  const log = (message: string, meta: Readonly<Record<string, unknown>>): void => {
    deps.logger.info(message, { meta })
  }

  return {
    async list() {
      const kind = deps.kind()
      if (kind === null) throw new Error('the widget library is not available')
      const page = await kind.query({ limit: WIDGET_LIBRARY_MAX })
      const entries = page.records
        .map((row) => row.data)
        .toSorted((a, b) => b.publishedAt - a.publishedAt)
      return { entries, max: WIDGET_LIBRARY_MAX }
    },

    publish: (actor, design, replaceId) =>
      serialised(async () => {
        const kind = deps.kind()
        if (kind === null) return refused('unavailable')
        const violation = widgetDesignBoundsViolation(design)
        if (violation !== null) {
          log('widget library publish refused — the design is over a bound', {
            userId: actor.userId,
            reason: violation,
          })
          return refused(violation)
        }
        if (replaceId !== undefined) {
          const existing = await kind.get(replaceId)
          if (existing === null) return refused('not-found')
          if (existing.data.authorId !== actor.userId && !actor.isAdmin) {
            log('widget library replace refused — not the author', {
              userId: actor.userId,
              entryId: replaceId,
            })
            return refused('not-author')
          }
          const entry: SharedWidgetDesign = {
            ...existing.data,
            design,
            publishedAt: now(),
          }
          await kind.put({ id: entry.id, data: entry })
          log('widget library entry replaced', {
            userId: actor.userId,
            entryId: entry.id,
          })
          return { status: 'ok', entry }
        }
        if ((await kind.count({})) >= WIDGET_LIBRARY_MAX) {
          log('widget library publish refused — the library is full', {
            userId: actor.userId,
            max: WIDGET_LIBRARY_MAX,
          })
          return refused('limit')
        }
        const entry: SharedWidgetDesign = {
          id: randomUUID(),
          design,
          authorId: actor.userId,
          authorName: actor.name,
          publishedAt: now(),
        }
        await kind.put({ id: entry.id, data: entry })
        log('widget library entry published', {
          userId: actor.userId,
          entryId: entry.id,
        })
        return { status: 'ok', entry }
      }),

    unpublish: (actor, id) =>
      serialised(async () => {
        const kind = deps.kind()
        if (kind === null) return refused('unavailable')
        const existing = await kind.get(id)
        if (existing === null) return refused('not-found')
        if (existing.data.authorId !== actor.userId && !actor.isAdmin) {
          log('widget library unpublish refused — not the author', {
            userId: actor.userId,
            entryId: id,
          })
          return refused('not-author')
        }
        await kind.delete(id)
        log('widget library entry unpublished', {
          userId: actor.userId,
          entryId: id,
        })
        return { status: 'ok', entry: existing.data }
      }),
  }
}
