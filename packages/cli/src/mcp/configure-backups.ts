/**
 * Backups: read the state, set a schedule on an existing destination.
 *
 * `configure_backups` reads the destinations, the schedules and the last run result.
 * `configure_backup_schedule_set` changes only WHEN a destination is backed up to (a cron, on or
 * off), through the same two-step gate as the other configure writes. It never creates a
 * destination (a destination can carry a secret — that is the admin UI) and never restores or
 * deletes anything.
 *
 * Re-sending a schedule must carry what it already holds (`databases`, `dataSources`, retention):
 * a schedule re-sent without `databases` falls back to the settings database only (D382, D852).
 * An existing schedule is therefore updated from its own stored row, never rebuilt.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type DryRunOutcome, type GatedToolSpec, type HubClient } from '@dominevo/develop'
import { z } from 'zod'
import { ConfirmTokenSchema, adminGated, type AdminGatedResult } from './configure-common.js'
import type { McpContext, ToolTextResult } from './context.js'
import { ADMIN_ONLY_NOTE, noSessionResult, readQuery, type NoSessionResult } from './ops-hub.js'
import { text } from './tool-result.js'
import { formatLocalTime } from './local-time.js'

export const BACKUP_SCHEDULE_SET_TOOL = 'configure_backup_schedule_set'
const RECENT_RUNS = 3

const DestinationSchema = z.looseObject({
  id: z.string(),
  displayName: z.string().optional(),
  label: z.string().optional(),
  enabled: z.boolean(),
  retentionCount: z.number(),
  cron: z.string().optional(),
  nextRunAt: z.number().optional(),
  lastSuccessAt: z.number().optional(),
  lastAttemptAt: z.number().optional(),
  lastError: z.string().optional(),
})
const DestinationsSchema = z.array(DestinationSchema)

const ScheduleSchema = z.looseObject({
  id: z.string(),
  label: z.string(),
  cron: z.string(),
  enabled: z.boolean(),
  locationIds: z.array(z.string()),
  retentionCount: z.number(),
  dataSources: z.array(z.string()).optional(),
  databases: z.array(z.string()).optional(),
  lastAttemptAt: z.number().optional(),
  lastSuccessAt: z.number().optional(),
  lastError: z.string().optional(),
  nextRunAt: z.number().optional(),
})
type Schedule = z.infer<typeof ScheduleSchema>
const SchedulesSchema = z.array(ScheduleSchema)

const RunsSchema = z.array(
  z.looseObject({
    id: z.string(),
    state: z.string(),
    requestedAt: z.number(),
    finishedAt: z.number().optional(),
    error: z.string().optional(),
  }),
)

const PreviewSchema = z.looseObject({
  ok: z.boolean(),
  error: z.string().optional(),
  nextRuns: z.array(z.number()),
})

function refusal(tool: string, hint: string | null): { status: 'refused'; reason: string } {
  return { status: 'refused', reason: ADMIN_ONLY_NOTE(tool, hint) }
}

export async function readBackups(
  ctx: McpContext,
): Promise<Record<string, unknown> | NoSessionResult> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return noSessionResult(outcome)
  const { client, tier, adminHint } = outcome.connection
  if (tier !== 'admin') return refusal('backup.listDestinations', adminHint)
  const unavailable: { [part: string]: string } = {}
  const [destinations, schedules, runs] = await Promise.all([
    readQuery(client, 'backup.listDestinations', undefined, DestinationsSchema),
    readQuery(client, 'backup.listSchedules', undefined, SchedulesSchema),
    readQuery(client, 'backup.listRuns', undefined, RunsSchema),
  ])
  if (!destinations.ok) unavailable['destinations'] = destinations.reason
  if (!schedules.ok) unavailable['schedules'] = schedules.reason
  if (!runs.ok) unavailable['runs'] = runs.reason
  const recent = runs.ok
    ? runs.value.toSorted((a, b) => b.requestedAt - a.requestedAt).slice(0, RECENT_RUNS)
    : []
  return {
    status: 'ok',
    destinations: destinations.ok
      ? destinations.value.map((d) => ({
          id: d.id,
          name: d.label ?? d.displayName ?? d.id,
          enabled: d.enabled,
          retentionCount: d.retentionCount,
          schedule: d.cron ?? null,
          nextRunAt: d.nextRunAt ?? null,
          nextRun: d.nextRunAt === undefined ? null : formatLocalTime(d.nextRunAt),
          lastSuccessAt: d.lastSuccessAt ?? null,
          lastAttemptAt: d.lastAttemptAt ?? null,
          lastError: d.lastError ?? null,
        }))
      : [],
    schedules: schedules.ok ? schedules.value : [],
    lastRun: recent[0] ?? null,
    recentRuns: recent,
    unavailable,
    next: `Change when a destination is backed up to with ${BACKUP_SCHEDULE_SET_TOOL}. A new destination, its credentials and the encryption key are set up in the admin UI (System → Storage & backup).`,
  }
}

export interface BackupScheduleSetArgs {
  readonly destinationId: string
  readonly cron: string
  readonly enabled?: boolean
  /** Which schedule to change when several already target the destination. */
  readonly scheduleId?: string
}

interface Plan {
  readonly payload: Record<string, unknown>
  readonly describe: Record<string, unknown>
}

type Planned =
  | { readonly ok: true; readonly plan: Plan }
  | { readonly ok: false; readonly problem: string }

async function planSchedule(client: HubClient, args: BackupScheduleSetArgs): Promise<Planned> {
  const destinations = await readQuery(
    client,
    'backup.listDestinations',
    undefined,
    DestinationsSchema,
  )
  if (!destinations.ok) return { ok: false, problem: destinations.reason }
  const destination = destinations.value.find((d) => d.id === args.destinationId)
  if (destination === undefined) {
    return {
      ok: false,
      problem: `no such backup destination: ${args.destinationId}; the ones this hub has: ${destinations.value.map((d) => d.id).join(', ') || 'none'}`,
    }
  }
  if (!destination.enabled) {
    return {
      ok: false,
      problem: `${args.destinationId} is disabled, so nothing would be written to it; enable it in the admin UI (System → Storage & backup) first`,
    }
  }
  const preview = await readQuery(
    client,
    'backup.previewSchedule',
    { cron: args.cron },
    PreviewSchema,
  )
  if (!preview.ok) return { ok: false, problem: preview.reason }
  if (!preview.value.ok) {
    return { ok: false, problem: `${args.cron}: ${preview.value.error ?? 'not a valid cron'}` }
  }
  const schedules = await readQuery(client, 'backup.listSchedules', undefined, SchedulesSchema)
  if (!schedules.ok) return { ok: false, problem: schedules.reason }
  const targeting = schedules.value.filter((s) => s.locationIds.includes(args.destinationId))
  const chosen = chooseSchedule(targeting, args.scheduleId)
  if (chosen.kind === 'ambiguous') {
    return {
      ok: false,
      problem: `${targeting.length} schedules target ${args.destinationId} (${targeting.map((s) => `${s.id}: ${s.label}`).join('; ')}); say which one with scheduleId`,
    }
  }
  if (chosen.kind === 'unknown') {
    return {
      ok: false,
      problem: `scheduleId ${args.scheduleId ?? ''} does not target ${args.destinationId}`,
    }
  }
  const enabled = args.enabled ?? true
  const nextRuns = preview.value.nextRuns.map((ms) => formatLocalTime(ms))
  if (chosen.kind === 'existing') {
    const { id, label, locationIds, retentionCount, dataSources, databases } = chosen.schedule
    return {
      ok: true,
      plan: {
        payload: {
          id,
          label,
          cron: args.cron,
          enabled,
          locationIds,
          retentionCount,
          ...(dataSources === undefined ? {} : { dataSources }),
          ...(databases === undefined ? {} : { databases }),
        },
        describe: {
          action: 'change the schedule',
          schedule: { id, label },
          before: { cron: chosen.schedule.cron, enabled: chosen.schedule.enabled },
          after: { cron: args.cron, enabled },
          nextRuns,
          kept: 'its destinations, retention and the databases it carries are unchanged',
        },
      },
    }
  }
  const name = destination.label ?? destination.displayName ?? destination.id
  return {
    ok: true,
    plan: {
      payload: {
        label: `Backup to ${name}`,
        cron: args.cron,
        enabled,
        locationIds: [args.destinationId],
        retentionCount: Math.max(1, Math.round(destination.retentionCount)),
      },
      describe: {
        action: 'create a schedule',
        destination: args.destinationId,
        cron: args.cron,
        enabled,
        nextRuns,
        carries: 'the settings database (the minimum); more databases are chosen in the admin UI',
      },
    },
  }
}

type Chosen =
  | { readonly kind: 'existing'; readonly schedule: Schedule }
  | { readonly kind: 'none' }
  | { readonly kind: 'ambiguous' }
  | { readonly kind: 'unknown' }

function chooseSchedule(targeting: readonly Schedule[], scheduleId: string | undefined): Chosen {
  if (scheduleId !== undefined) {
    const hit = targeting.find((s) => s.id === scheduleId)
    return hit === undefined ? { kind: 'unknown' } : { kind: 'existing', schedule: hit }
  }
  const [only, ...rest] = targeting
  if (only === undefined) return { kind: 'none' }
  return rest.length === 0 ? { kind: 'existing', schedule: only } : { kind: 'ambiguous' }
}

export function backupScheduleSetSpec(client: HubClient): GatedToolSpec<BackupScheduleSetArgs> {
  return {
    tool: BACKUP_SCHEDULE_SET_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const planned = await planSchedule(client, args)
      return planned.ok
        ? { confirmable: true, describe: planned.plan.describe }
        : { confirmable: false, describe: { problem: planned.problem } }
    },
    async execute(args) {
      const planned = await planSchedule(client, args)
      if (!planned.ok) throw new Error(planned.problem)
      const saved = await client.call('POST', 'backup.upsertSchedule', planned.plan.payload)
      return { applied: planned.plan.describe['action'], schedule: saved }
    },
  }
}

export async function backupScheduleSet(
  ctx: McpContext,
  args: BackupScheduleSetArgs,
  confirmToken: string | undefined,
): Promise<AdminGatedResult> {
  return adminGated(ctx, backupScheduleSetSpec, args, confirmToken)
}

export function registerBackupTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    'configure_backups',
    'Read the backups: each destination (enabled, schedule, last success, last error), the schedules, and the result of the last runs. Writes nothing. Needs an admin `dominevo login` session.',
    {},
    async (): Promise<ToolTextResult> => text(await readBackups(ctx)),
  )
  server.tool(
    BACKUP_SCHEDULE_SET_TOOL,
    'Set WHEN an existing backup destination is backed up to: a 5-field cron and on/off. An existing schedule of the destination is changed in place (its retention and databases are kept); a destination with none gets one. It never creates a destination or touches credentials or encryption (admin UI, System → Storage & backup). Two steps: call without confirm_token for a preview with the next run times and a one-shot token, then call again with the SAME arguments and that token. Needs an admin `dominevo login` session.',
    {
      destinationId: z.string().min(1),
      cron: z.string().min(1),
      enabled: z.boolean().optional(),
      scheduleId: z.string().optional(),
      confirm_token: ConfirmTokenSchema,
    },
    async ({ destinationId, cron, enabled, scheduleId, confirm_token }): Promise<ToolTextResult> =>
      text(
        await backupScheduleSet(
          ctx,
          {
            destinationId,
            cron,
            ...(enabled === undefined ? {} : { enabled }),
            ...(scheduleId === undefined ? {} : { scheduleId }),
          },
          confirm_token,
        ),
      ),
  )
}
