import { customAction, defineCustomActions } from '@dominevo/types'
import { z } from 'zod'
import { PlexImportReportSchema } from './plex-import.js'

const Started = z.object({ started: z.boolean(), message: z.string() })

/**
 * The Plex import. Admin only: it reads every Plex user's history and writes other users' progress.
 * Both start the work in the background (a library of thousands of items outlives a request) and
 * `plexImportStatus` answers where it is and, when done, the report.
 */
export const mediaLibraryActions = defineCustomActions({
  plexImportPreview: customAction(z.void().optional(), Started, {
    kind: 'mutation',
    auth: 'admin',
  }),
  plexImportRun: customAction(z.void().optional(), Started, {
    kind: 'mutation',
    auth: 'admin',
  }),
  plexImportStatus: customAction(
    z.void().optional(),
    z.object({
      running: z.boolean(),
      mode: z.enum(['preview', 'run']).nullable(),
      startedAt: z.number().int().nullable(),
      error: z.string().nullable(),
      report: PlexImportReportSchema.nullable(),
    }),
    { kind: 'query', auth: 'admin' },
  ),
})
