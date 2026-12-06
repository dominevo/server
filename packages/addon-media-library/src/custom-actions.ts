import { customAction, defineCustomActions, MediaItemKindSchema } from '@dominevo/types'
import { z } from 'zod'
import { PlexImportReportSchema } from './plex-import.js'

/** A settings button sends its resolved params object (`{}` here); a void input refused it. */
const NoInput = z.object({})
const Started = z.object({ started: z.boolean(), message: z.string() })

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
  // Item blocks: an admin hides one series or movie from chosen users (nothing else hides anything).
  listItemBlocks: customAction(NoInput, z.array(ItemBlock), { kind: 'query', auth: 'admin' }),
  listBlockableUsers: customAction(NoInput, z.array(BlockUser), { kind: 'query', auth: 'admin' }),
  setItemBlocks: customAction(
    z.object({ itemId: z.string().min(1), userIds: z.array(z.string()) }),
    z.object({ itemId: z.string(), userIds: z.array(z.string()) }),
    { kind: 'mutation', auth: 'admin' },
  ),
})
