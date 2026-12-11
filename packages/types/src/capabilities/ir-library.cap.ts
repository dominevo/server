import { z } from 'zod'
import { IrPayloadSchema } from '../ir/ir-payload.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/** Why a library read failed: a typed reason, never a bare "not available". */
export const IrLibraryErrorSchema = z.discriminatedUnion('reason', [
  z.object({
    reason: z.literal('rate-limited'),
    message: z.string(),
    /** Epoch milliseconds when the limit lifts, or null when the host did not say. */
    retryAt: z.number().nullable(),
  }),
  z.object({ reason: z.literal('unreachable'), message: z.string() }),
  z.object({ reason: z.literal('not-found'), message: z.string() }),
])
export type IrLibraryError = z.infer<typeof IrLibraryErrorSchema>

const failed = z.object({ status: z.literal('failed'), error: IrLibraryErrorSchema })

/** One source = one tab in the UI. */
export const IrLibrarySourceSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /** The top-level groups a search may narrow to. */
  categories: z.array(z.string()),
})
export type IrLibrarySource = z.infer<typeof IrLibrarySourceSchema>

export const IrLibraryEntrySchema = z.object({
  kind: z.enum(['dir', 'file']),
  path: z.string(),
  name: z.string(),
})
export type IrLibraryEntry = z.infer<typeof IrLibraryEntrySchema>

export const IrLibraryFileSummarySchema = z.object({
  fileId: z.string().min(1),
  name: z.string(),
  path: z.string(),
  protocol: z.string().optional(),
  commandCount: z.number().int().nonnegative().optional(),
})
export type IrLibraryFileSummary = z.infer<typeof IrLibraryFileSummarySchema>

export const IrLibraryCommandSchema = z.object({
  name: z.string(),
  /** A SmartIR source key is a `source`; everything else a `command`. */
  group: z.enum(['command', 'source']),
  code: IrPayloadSchema,
})
export type IrLibraryCommandOut = z.infer<typeof IrLibraryCommandSchema>

export const IrLibraryFileCoverageSchema = z.object({
  fileId: z.string(),
  served: z.array(z.string()),
  missing: z.array(z.string()),
})
export type IrLibraryFileCoverage = z.infer<typeof IrLibraryFileCoverageSchema>

const sourceInput = z.object({ sourceId: z.string().min(1) })

/**
 * ir-library — pluggable IR code databases (planning#1130). A provider
 * declares one or more SOURCES (`describe`), each browsed, searched and read
 * server-side with a bounded cache; the admin UI no longer fetches a library
 * from the browser.
 *
 * Collection: `describe` returns an array, so the generated mount concat-fans
 * it across every enabled provider (one entry = one tab). The other methods
 * name their source with `sourceId`; a caller that knows which addon declared
 * it pins that provider with `addonId`. A failure comes back as
 * `{ status: 'failed', error }` with a typed reason (`rate-limited` with
 * `retryAt`, `unreachable`, `not-found`).
 */
export const irLibraryCapability = {
  name: 'ir-library',
  scope: 'system',
  mode: 'collection',
  methods: {
    /** The sources this provider offers. */
    describe: method(z.object({}), z.array(IrLibrarySourceSchema), {
      auth: 'admin',
      role: 'admin',
    }),
    /** Folders first, then files, of one folder of a source. */
    browse: method(
      sourceInput.extend({ path: z.string() }),
      z.discriminatedUnion('status', [
        z.object({ status: z.literal('ok'), entries: z.array(IrLibraryEntrySchema) }),
        failed,
      ]),
      { auth: 'admin', role: 'admin' },
    ),
    /** Files of a source whose name or path contains the query. */
    search: method(
      sourceInput.extend({ query: z.string(), category: z.string().optional() }),
      z.discriminatedUnion('status', [
        z.object({
          status: z.literal('ok'),
          files: z.array(IrLibraryFileSummarySchema),
          /** True when more files matched than are listed. */
          truncated: z.boolean(),
        }),
        failed,
      ]),
      { auth: 'admin', role: 'admin' },
    ),
    /** One file's commands, in the payload types the remote bindings use. */
    readFile: method(
      sourceInput.extend({ fileId: z.string().min(1) }),
      z.discriminatedUnion('status', [
        z.object({
          status: z.literal('ok'),
          fileId: z.string(),
          name: z.string(),
          commands: z.array(IrLibraryCommandSchema),
          /** Commands the file has that could not be turned into a payload, with the reason. */
          skipped: z.array(z.object({ name: z.string(), reason: z.string() })),
        }),
        failed,
      ]),
      { auth: 'admin', role: 'admin' },
    ),
    /** Per file, which of the given role names it can serve (the import's own name → role matching). */
    coverage: method(
      sourceInput.extend({
        fileIds: z.array(z.string().min(1)).max(50),
        roleNames: z.array(z.string().min(1)).max(200),
      }),
      z.discriminatedUnion('status', [
        z.object({ status: z.literal('ok'), files: z.array(IrLibraryFileCoverageSchema) }),
        failed,
      ]),
      { auth: 'admin', role: 'admin' },
    ),
  },
  vocabulary: {
    notOperatorFacing: 'a read-only code database the remote editor browses; never actuated',
  },
} as const satisfies CapabilityDefinition

export type IIrLibraryProvider = InferProvider<typeof irLibraryCapability>
