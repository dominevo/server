/** `track_funnel` and `occupancy_audit`: read-only hub analyses that answer with an issue-ready markdown report. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { OccupancyAuditArgsSchema, occupancyAudit } from '../occupancy-audit/occupancy-audit.js'
import { TrackFunnelArgsSchema, trackFunnel } from '../track-funnel/track-funnel.js'
import { type AnalysisReply, analysisReply } from './output.js'
import type { ReadHub } from './read-hub.js'

export interface AnalysisDeps {
  readonly getHub: () => Promise<ReadHub>
  readonly now: () => number
}

export const ANALYSIS_TOOL_NAMES = ['track_funnel', 'occupancy_audit'] as const

interface ErrorReply {
  [key: string]: unknown
  content: { type: 'text'; text: string }[]
  isError: true
}

async function guarded(run: () => Promise<AnalysisReply>): Promise<AnalysisReply | ErrorReply> {
  try {
    return await run()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { content: [{ type: 'text', text: `error: ${message}` }], isError: true }
  }
}

export function registerAnalysisTools(
  server: McpServer,
  deps: AnalysisDeps,
  only?: readonly string[],
): void {
  const wants = (name: string): boolean => only === undefined || only.includes(name)
  if (wants('track_funnel')) {
    server.tool(
      'track_funnel',
      'READ-ONLY. For one camera over the last 1-7 days (or around a local time / notification id): which motion and detection events became tracks, which did not and why (birth-decision suppression reasons, gate pass rates, per-class counts), plus a drill-down of one event. Answers with a structured result and a `report` field: issue-ready markdown with a timeline and chronological server log excerpts. It reports facts and proposes no change.',
      TrackFunnelArgsSchema.shape,
      (args) =>
        guarded(async () =>
          analysisReply(...flat(await trackFunnel(await deps.getHub(), args, deps.now()))),
        ),
    )
  }
  if (wants('occupancy_audit')) {
    server.tool(
      'occupancy_audit',
      'READ-ONLY. Why did zone occupancy for a camera / zone flip, and was it real? Lists the became-occupied / became-free flips with times, the notifications each fired, the parked-object registry events, the tracks overlapping the zone, a verdict per flip and chronological server log excerpts. Anything the hub API does not expose is listed as not available, never guessed. Answers with a structured result and a `report` field (issue-ready markdown); it proposes no change.',
      OccupancyAuditArgsSchema.shape,
      (args) =>
        guarded(async () =>
          analysisReply(...flat(await occupancyAudit(await deps.getHub(), args, deps.now()))),
        ),
    )
  }
}

function flat(o: {
  readonly structured: Record<string, unknown>
  readonly report: string
}): [Record<string, unknown>, string] {
  return [o.structured, o.report]
}
