import { customAction, defineCustomActions, MediaItemKindSchema } from '@dominevo/types'
import { z } from 'zod'
import { ArrFollowReportSchema } from './arr-follow-import.js'
import { PinRefusalReasonSchema } from './folder-pins.js'
import { ArrImportReportSchema } from './arr-import.js'
import { PlexImportReportSchema } from './plex-import.js'

/** A settings button sends its resolved params object (`{}` here); a void input refused it. */
const NoInput = z.object({})
const Started = z.object({ started: z.boolean(), message: z.string() })
/** The arr import refuses by name: a source still on, or one already running. */
const ArrStarted = z.object({
  started: z.boolean(),
  message: z.string(),
  refused: z.enum(['arr-source-on', 'already-running']).nullable(),
})

/** Which of the two apps' follows to import; none named means both. */
const FollowKind = z.object({ kind: z.enum(['series', 'movie']).optional() })

const ArrFollowStarted = z.object({
  started: z.boolean(),
  message: z.string(),
  refused: z.enum(['no-arr-connection', 'already-running']).nullable(),
})

/**
 * The Plex import. Admin only: it reads every Plex user's history and writes other users' progress.
 * Both start the work in the background (a library of thousands of items outlives a request) and
 * `plexImportStatus` answers where it is and, when done, the report.
 */
const BlockUser = z.object({ id: z.string(), username: z.string() })
const ItemBlock = z.object({
  itemId: z.string(),
  title: z.string(),
  kind: MediaItemKindSchema,
  users: z.array(BlockUser),
})

export const mediaLibraryActions = defineCustomActions({
  /** The YouTube settings button: try the saved Google key with one read and say in words whether it works. */
  youtubeCheckKey: customAction(NoInput, Started, { kind: 'mutation', auth: 'admin' }),
  plexImportPreview: customAction(NoInput, Started, {
    kind: 'mutation',
    auth: 'admin',
  }),
  plexImportRun: customAction(NoInput, Started, {
    kind: 'mutation',
    auth: 'admin',
  }),
  plexImportStatus: customAction(
    NoInput,
    z.object({
      running: z.boolean(),
      mode: z.enum(['preview', 'run']).nullable(),
      startedAt: z.number().int().nullable(),
      error: z.string().nullable(),
      report: PlexImportReportSchema.nullable(),
    }),
    { kind: 'query', auth: 'admin' },
  ),
  // The Sonarr/Radarr import: link the arr rows to the folder rows already in the library, carry the state over.
  arrImportPreview: customAction(NoInput, ArrStarted, { kind: 'mutation', auth: 'admin' }),
  arrImportRun: customAction(NoInput, ArrStarted, { kind: 'mutation', auth: 'admin' }),
  arrImportStatus: customAction(
    NoInput,
    z.object({
      running: z.boolean(),
      mode: z.enum(['preview', 'run']).nullable(),
      startedAt: z.number().int().nullable(),
      error: z.string().nullable(),
      report: ArrImportReportSchema.nullable(),
    }),
    { kind: 'query', auth: 'admin' },
  ),
  // Follow what Sonarr and Radarr monitor: reads the apps (connection only, the source switch may be off).
  arrFollowImportPreview: customAction(FollowKind, ArrFollowStarted, {
    kind: 'mutation',
    auth: 'admin',
  }),
  arrFollowImportRun: customAction(FollowKind, ArrFollowStarted, {
    kind: 'mutation',
    auth: 'admin',
  }),
  arrFollowImportStatus: customAction(
    NoInput,
    z.object({
      running: z.boolean(),
      mode: z.enum(['preview', 'run']).nullable(),
      startedAt: z.number().int().nullable(),
      error: z.string().nullable(),
      report: ArrFollowReportSchema.nullable(),
    }),
    { kind: 'query', auth: 'admin' },
  ),
  // A pinned match: this folder (or movie file) is that title, whatever its name says. A later "match to…"
  // screen writes the same record; an arr pin underneath is untouched.
  setPinnedMatch: customAction(
    z.object({
      path: z.string().min(1),
      kind: z.enum(['series', 'movie']),
      tvdbId: z.number().int().nullable(),
      tmdbId: z.number().int().nullable(),
    }),
    z.object({
      path: z.string(),
      pinned: z.boolean(),
      reason: PinRefusalReasonSchema.nullable(),
      /** How many titles chosen by hand this pin replaced. */
      replaced: z.number().int(),
    }),
    { kind: 'mutation', auth: 'admin' },
  ),
  clearPinnedMatch: customAction(
    z.object({ path: z.string().min(1) }),
    z.object({ path: z.string(), pinned: z.boolean() }),
    { kind: 'mutation', auth: 'admin' },
  ),
  // Item blocks: an admin hides one series or movie from chosen users (nothing else hides anything).
  listItemBlocks: customAction(NoInput, z.array(ItemBlock), { kind: 'query', auth: 'admin' }),
  listBlockableUsers: customAction(NoInput, z.array(BlockUser), { kind: 'query', auth: 'admin' }),
  setItemBlocks: customAction(
    z.object({ itemId: z.string().min(1), userIds: z.array(z.string()) }),
    z.object({ itemId: z.string(), userIds: z.array(z.string()) }),
    { kind: 'mutation', auth: 'admin' },
  ),
})
