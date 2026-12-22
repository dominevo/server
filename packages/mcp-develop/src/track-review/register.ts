/** The four local `track_review_*` MCP tools. Only `track_review_apply` and `track_review_backfill_origin` write; `track_review_triage` is a hub tool (pipelineAnalytics.getTrackReviewTriage). */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { ApplyPlanSchema, applyPlan } from './apply.js'
import { backfillOrigins } from './backfill.js'
import type { ReviewAccess } from './config.js'
import { clampImageBytes, fetchTrackFrame } from './frame.js'
import type { ReviewHub } from './hub-api.js'
import { buildPlan, VerdictSchema } from './plan.js'

export interface TrackReviewDeps {
  readonly getHub: (access?: ReviewAccess) => ReviewHub | Promise<ReviewHub>
  readonly now: () => number
  readonly random: () => number
}

type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
interface ToolReply {
  [key: string]: unknown
  content: ToolContent[]
  isError?: boolean
}

function json(value: unknown): ToolContent {
  return { type: 'text', text: JSON.stringify(value, null, 2) }
}

/** A failure the model can read. The message never carries a credential. */
async function guarded(run: () => Promise<ToolReply>): Promise<ToolReply> {
  try {
    return await run()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      content: [{ type: 'text', text: `error: ${message}` }],
      isError: true,
    }
  }
}

export function registerTrackReviewTools(server: McpServer, deps: TrackReviewDeps): void {
  server.tool(
    'track_review_frame',
    'READ-ONLY. The best clean frame for one track (returned as an image, size-bounded) plus its features and trajectory envelope, so the reviewer can judge the class by eye. A whole-scene frame is preferred; if only the thumbnail crop fits, imageSpace is "crop", the envelope is withheld (its coordinates are full-frame and do not map onto a crop) and a WARNING says so.',
    {
      deviceId: z.number().int(),
      trackId: z.string(),
      maxBytes: z.number().optional().describe('image size cap, default 1.5 MB, max 4 MB'),
    },
    (args) =>
      guarded(async () => {
        const frame = await fetchTrackFrame(
          await deps.getHub(),
          args.deviceId,
          args.trackId,
          clampImageBytes(args.maxBytes),
        )
        const { image, ...rest } = frame
        const content: ToolContent[] = [
          ...(frame.warning !== undefined
            ? [{ type: 'text' as const, text: `WARNING: ${frame.warning}` }]
            : []),
          json(rest),
        ]
        if (image !== undefined) {
          content.push({
            type: 'image',
            data: image.base64,
            mimeType: image.mimeType,
          })
        }
        return { content }
      }),
  )

  server.tool(
    'track_review_plan',
    'LOCAL, NO HUB CALL. Turn verdicts (correct | wrong-class | false-positive | pipeline-bug | unsure) into the exact write plan: per track the steps, the subjects to box and whether the frame is marked complete. Show it to the operator before track_review_apply.',
    {
      verdicts: z.array(VerdictSchema).max(500),
      collectionName: z
        .string()
        .optional()
        .describe('carried in the plan so track_review_apply needs no separate argument'),
    },
    (args) =>
      guarded(async () => ({
        content: [json(buildPlan(args.verdicts, args.collectionName))],
      })),
  )

  server.tool(
    'track_review_apply',
    'WRITES to the hub (needs an admin token). Executes a plan from track_review_plan: flags tracks for training, copies a frame, saves the corrected annotations, optionally marks frames complete, adds them to the named collection. Refuses without confirm:true. Idempotent; never replaces existing annotations unless overwrite:true. Returns a per-track log and the corpus KPI before/after.',
    {
      plan: ApplyPlanSchema,
      collectionName: z
        .string()
        .optional()
        .describe(
          'created if it does not exist; wins over plan.collectionName; one of the two is required',
        ),
      confirm: z.boolean().describe('must be true — the operator has seen the plan'),
      overwrite: z.boolean().optional(),
    },
    (args) =>
      guarded(async () => {
        const result = await applyPlan(
          await deps.getHub(args.confirm ? 'write' : 'read'),
          args.plan,
          {
            confirm: args.confirm,
            collectionName: args.collectionName,
            overwrite: args.overwrite === true,
          },
        )
        return {
          content: [json(result)],
          ...(result.refused !== undefined ? { isError: true } : {}),
        }
      }),
  )

  server.tool(
    'track_review_backfill_origin',
    "DRY-RUN BY DEFAULT; WRITES (admin token) only with confirm:true. For annotations saved before origins existed, reconstruct each row's origin by EXACT rectangle match against the pipeline box the hub re-derives for its frame, so the review can tell an accepted box from an edited one. Name a collection or give frameIds (it never walks the whole corpus). Returns, per frame, the rows that would get an origin, the rows that stay unmatched (and so approximate), and rows that already have one. Writes only the origin column — ids, creation time and export stamps survive — and never overwrites an existing origin.",
    {
      collectionName: z.string().optional().describe('backfill every frame of this collection'),
      frameIds: z.array(z.string()).max(500).optional().describe('or these frames'),
      confirm: z.boolean().optional().describe('must be true to write; absent = dry-run'),
    },
    (args) =>
      guarded(async () => {
        const result = await backfillOrigins(
          await deps.getHub(args.confirm === true ? 'write' : 'read'),
          {
            confirm: args.confirm === true,
            ...(args.collectionName !== undefined ? { collectionName: args.collectionName } : {}),
            ...(args.frameIds !== undefined ? { frameIds: args.frameIds } : {}),
          },
        )
        return {
          content: [json(result)],
          ...(result.refused !== undefined ? { isError: true } : {}),
        }
      }),
  )
}
