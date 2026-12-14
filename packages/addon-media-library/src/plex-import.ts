import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import type { AuditWriter } from './audit-ledger.js'
import type { LibraryDb } from './db.js'
import { isWatched, type LibraryStore } from './library-store.js'
import { deletePins, loadSourcePins, writePins } from './pins.js'
import type { PlexCatalog, PlexUser, PlexViewState } from './plex-client.js'
import { matchCatalog, UNMATCHED_LISTED } from './plex-match.js'
import { type DominevoUserRef, matchUsers, parseUserMap, type UserMatch } from './plex-users.js'

export const PlexUserReportSchema = z.object({
  plexUser: z.string(),
  dominevoUser: z.string().nullable(),
  /** Why the user was left out; `null` when imported. */
  skipped: z.string().nullable(),
  watched: z.number().int(),
  inProgress: z.number().int(),
  /** Positions written (a run) or that would be (a preview). */
  applied: z.number().int(),
  /** Positions left alone because Dominevo already holds an equal or newer one. */
  keptNewer: z.number().int(),
  /** Plex items this user watched that match nothing in the library. */
  unmatched: z.number().int(),
})
export type PlexUserReport = z.infer<typeof PlexUserReportSchema>

export const PlexImportReportSchema = z.object({
  mode: z.enum(['preview', 'run']),
  startedAt: z.number().int(),
  finishedAt: z.number().int(),
  catalog: z.object({
    movies: z.number().int(),
    shows: z.number().int(),
    episodes: z.number().int(),
    matched: z.number().int(),
    unmatched: z.number().int(),
    unmatchedTitles: z.array(z.string()),
    via: z.record(z.string(), z.number().int()),
  }),
  /** Ids pinned onto items (written by a run, planned by a preview). */
  pins: z.number().int(),
  users: z.array(PlexUserReportSchema),
})
export type PlexImportReport = z.infer<typeof PlexImportReportSchema>

export interface PlexSource {
  catalog(): Promise<PlexCatalog>
  users(): Promise<PlexUser[]>
  viewStates(userToken: string): Promise<PlexViewState[]>
}

export interface PlexImportDeps {
  readonly plex: PlexSource
  readonly store: LibraryStore
  readonly db: LibraryDb
  readonly listUsers: () => Promise<readonly DominevoUserRef[]>
  readonly pathFrom: string
  readonly pathTo: string
  readonly userMap: string
  readonly logger: IScopedLogger
  readonly now: () => number
}

const labelOf = (user: PlexUser): string => user.username || user.title || user.id

/** What one Plex state becomes here: in progress when Plex holds an offset, otherwise watched. */
function progressOf(state: PlexViewState): {
  positionMs: number
  durationMs: number
  watched: boolean
  updatedAt: number
} {
  const updatedAt = state.lastViewedAtMs ?? 0
  if (state.viewOffsetMs > 0) {
    return {
      positionMs: state.viewOffsetMs,
      durationMs: state.durationMs,
      watched: isWatched(state.viewOffsetMs, state.durationMs),
      updatedAt,
    }
  }
  return {
    positionMs: state.durationMs,
    durationMs: state.durationMs,
    watched: true,
    updatedAt,
  }
}

/**
 * One import pass. `preview` reads everything and writes NOTHING; `run` pins ids and brings progress in
 * through the store's newer-wins path, so running it again changes nothing and never overwrites a newer
 * Dominevo position. No connection is kept: this is the whole of it.
 */
export async function runPlexImport(
  deps: PlexImportDeps,
  mode: 'preview' | 'run',
): Promise<PlexImportReport> {
  const { logger, store } = deps
  const startedAt = deps.now()
  const dry = mode === 'preview'
  const catalog = await deps.plex.catalog()
  const match = matchCatalog(
    catalog,
    await store.queryAllItems(),
    { from: deps.pathFrom, to: deps.pathTo },
    await loadSourcePins(deps.db, 'plex', (message) => logger.warn(message)),
  )
  if (!dry) {
    await writePins(deps.db, 'plex', match.pins, deps.now())
    await deletePins(deps.db, 'plex', match.stalePins)
  }

  const matches: UserMatch[] = matchUsers(
    await deps.plex.users(),
    await deps.listUsers(),
    parseUserMap(deps.userMap),
  )
  const users: PlexUserReport[] = []
  for (const entry of matches) {
    const report = await importUser(deps, entry, match.itemByRatingKey, dry)
    users.push(report)
    logger.info('plex import user', {
      meta: {
        mode,
        plexUser: report.plexUser,
        dominevoUser: report.dominevoUser,
        skipped: report.skipped,
        watched: report.watched,
        inProgress: report.inProgress,
        applied: report.applied,
        keptNewer: report.keptNewer,
        unmatched: report.unmatched,
      },
    })
  }
  const finishedAt = deps.now()
  logger.info('plex import finished', {
    meta: {
      mode,
      matched: match.matched,
      unmatched: match.unmatched,
      pins: match.pins.length,
      users: users.length,
      skippedUsers: users.filter((user) => user.skipped !== null).length,
    },
  })
  return {
    mode,
    startedAt,
    finishedAt,
    catalog: {
      movies: catalog.movies.length,
      shows: catalog.shows.length,
      episodes: catalog.episodes.length,
      matched: match.matched,
      unmatched: match.unmatched,
      unmatchedTitles: match.unmatchedTitles.slice(0, UNMATCHED_LISTED),
      via: { ...match.via },
    },
    pins: match.pins.length,
    users,
  }
}

async function importUser(
  deps: PlexImportDeps,
  entry: UserMatch,
  itemByRatingKey: ReadonlyMap<string, string>,
  dry: boolean,
): Promise<PlexUserReport> {
  const empty = {
    plexUser: labelOf(entry.plex),
    dominevoUser: entry.user?.username ?? null,
    watched: 0,
    inProgress: 0,
    applied: 0,
    keptNewer: 0,
    unmatched: 0,
  }
  if (entry.user === null || entry.plex.token === null) {
    return { ...empty, skipped: entry.reason ?? 'no matching user' }
  }
  let states: PlexViewState[]
  try {
    states = await deps.plex.viewStates(entry.plex.token)
  } catch (error) {
    return {
      ...empty,
      skipped: `Plex refused this user's library: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  const out = { ...empty, skipped: null }
  for (const state of states) {
    const itemId = itemByRatingKey.get(state.ratingKey)
    if (itemId === undefined) {
      out.unmatched += 1
      continue
    }
    const next = progressOf(state)
    if (next.watched) out.watched += 1
    else out.inProgress += 1
    const written = await deps.store.importProgress(entry.user.id, { itemId, ...next }, dry)
    if (written) out.applied += 1
    else out.keptNewer += 1
  }
  return out
}

export interface PlexImportStatus {
  readonly running: boolean
  readonly mode: 'preview' | 'run' | null
  readonly startedAt: number | null
  readonly error: string | null
  readonly report: PlexImportReport | null
}

/** Runs one import at a time in the background; the report is read back with `status()`. */
export class PlexImportController {
  private running: 'preview' | 'run' | null = null
  private last: Omit<PlexImportStatus, 'running'> = {
    mode: null,
    startedAt: null,
    error: null,
    report: null,
  }

  constructor(
    private readonly logger: IScopedLogger,
    private readonly now: () => number,
    /** The audit record: one row per import run (or refused start). */
    private readonly audit?: AuditWriter,
  ) {}

  status(): PlexImportStatus {
    return { ...this.last, running: this.running !== null }
  }

  /** `false` when one is already running. `build` is called now and may throw (not configured). */
  start(
    mode: 'preview' | 'run',
    build: () => PlexImportDeps,
    secrets: readonly string[],
    after?: (report: PlexImportReport) => void,
  ): boolean {
    if (this.running !== null) {
      void this.audit?.record({
        action: 'plex-import',
        outcome: 'skipped',
        reason: 'already-running',
        detail: { mode },
      })
      return false
    }
    const deps = build()
    this.running = mode
    this.last = { mode, startedAt: this.now(), error: null, report: null }
    void (async (): Promise<void> => {
      try {
        const report = await runPlexImport(deps, mode)
        this.last = { ...this.last, report }
        void this.audit?.record({
          action: 'plex-import',
          outcome: 'ok',
          detail: {
            mode,
            durationMs: report.finishedAt - report.startedAt,
            matched: report.catalog.matched,
            unmatched: report.catalog.unmatched,
            pins: report.pins,
            users: report.users.length,
            applied: report.users.reduce((sum, user) => sum + user.applied, 0),
          },
        })
        after?.(report)
      } catch (error) {
        let message = error instanceof Error ? error.message : String(error)
        for (const secret of secrets) if (secret !== '') message = message.split(secret).join('***')
        this.logger.error('plex import failed', {
          meta: { mode, error: message },
        })
        this.last = { ...this.last, error: message }
        void this.audit?.record({
          action: 'plex-import',
          outcome: 'failed',
          reason: message,
          detail: { mode },
        })
      } finally {
        this.running = null
      }
    })()
    return true
  }
}
