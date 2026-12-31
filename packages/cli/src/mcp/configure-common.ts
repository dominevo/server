/**
 * What every `configure` tool of the P3b families shares: the admin-tier gate
 * (a write needs an admin session and the two-step dry run), the camera list
 * and the admin-UI link. A tool in this family never writes anywhere but
 * through an existing cap method with its own Zod schema; this file adds no
 * path of its own.
 */
import {
  confirmationCaller,
  HubHttpError,
  HubRpcError,
  runGated,
  type GatedResult,
  type GatedToolSpec,
  type HubClient,
} from '@dominevo/develop'
import { z } from 'zod'
import { safeMessage } from './api-tools.js'
import type { McpContext } from './context.js'
import { resolveLinkBase } from './link-base.js'
import {
  noSessionResult,
  readQuery,
  withHub,
  type NoSessionResult,
  type Read,
  type RefusedResult,
} from './ops-hub.js'

export type AdminGatedResult = GatedResult | NoSessionResult | RefusedResult

/** `confirm_token`, the second step of every gated tool. */
export const ConfirmTokenSchema = z.string().optional()

/**
 * Drive one gated write. Resolves the hub, refuses a credential that is not
 * admin-scoped (the dry run would otherwise promise something `execute` cannot
 * do), then runs the spec through the mutation gate.
 */
export async function adminGated<A>(
  ctx: McpContext,
  makeSpec: (client: HubClient) => GatedToolSpec<A>,
  args: A,
  confirmToken: string | undefined,
): Promise<AdminGatedResult> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return noSessionResult(outcome)
  if (outcome.connection.tier !== 'admin') {
    return {
      status: 'refused',
      reason: outcome.connection.adminHint ?? 'this credential is not admin-scoped',
    }
  }
  const { connection } = outcome
  return runGated(
    ctx.gate,
    makeSpec(connection.client),
    args,
    confirmToken,
    confirmationCaller(connection),
  )
}

/** No answer came back: the hub may or may not have applied the write. */
const NO_ANSWER = /timed? ?out|timeout|socket hang up/i
/** Socket errors after which the request may already have reached the hub. */
const LOST_CODES: ReadonlySet<unknown> = new Set(['ECONNRESET', 'ECONNABORTED', 'EPIPE'])

/** A status that does not say what became of the write: a timeout, or a server or gateway error. */
const saysNothing = (status: number): boolean => status === 408 || status >= 500

function gotNoAnswer(err: unknown): boolean {
  // A success status with no envelope is an answer that did not arrive whole.
  if (err instanceof HubHttpError) return saysNothing(err.status) || err.status < 300
  if (err instanceof HubRpcError) return saysNothing(err.status) || NO_ANSWER.test(err.message)
  if (!(err instanceof Error)) return false
  return NO_ANSWER.test(err.message) || LOST_CODES.has(Reflect.get(err, 'code'))
}

export interface FailedWrite {
  /** What was being switched. */
  readonly what: string
  readonly applied: readonly string[]
  readonly notAttempted: readonly string[]
}

/** The error of a multi-write change that stopped part way, saying what is and is not known. */
export function failedWrite(tool: string, step: FailedWrite, err: unknown): Error {
  const why = safeMessage(err)
  const head = gotNoAnswer(err)
    ? `${step.what}: not confirmed, read it again (call ${tool} without a change): ${why}`
    : `${step.what} was not switched: ${why}`
  const rest = `already applied: ${step.applied.join(', ') || 'nothing'}; not attempted: ${step.notAttempted.join(', ') || 'nothing'}`
  return new Error(`${head} (${rest})`, { cause: err })
}

/** Who calls a tool whose hub session is optional; undefined without a session. */
export async function callerOf(ctx: McpContext): Promise<string | undefined> {
  const outcome = await ctx.hub()
  return outcome.ok ? confirmationCaller(outcome.connection) : undefined
}

/**
 * The hub of a tool that is for administrators only, reads included; anyone else gets a refusal
 * that says so, before any read.
 */
export async function administratorHub(
  ctx: McpContext,
  tool: string,
): Promise<
  | { readonly ok: true; readonly client: HubClient }
  | { readonly ok: false; readonly result: NoSessionResult | RefusedResult }
> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return { ok: false, result: noSessionResult(outcome) }
  const { client, tier, adminHint } = outcome.connection
  if (tier === 'admin') return { ok: true, client }
  return {
    ok: false,
    result: {
      status: 'refused',
      reason: `${tool} is for administrators only, and this login is not an administrator.${adminHint === null ? '' : ` ${adminHint}`}`,
    },
  }
}

const CameraListSchema = z.array(
  z.looseObject({
    id: z.number(),
    name: z.string(),
    disabled: z.boolean().optional(),
  }),
)

export interface CameraRef {
  readonly id: number
  readonly name: string
}

/** Every camera of the hub, by id and name. A failed read is a reason, never an empty list. */
export async function readCameras(client: HubClient): Promise<Read<readonly CameraRef[]>> {
  const read = await readQuery(
    client,
    'deviceManager.listAll',
    { projection: 'slim', isCamera: true },
    CameraListSchema,
  )
  if (!read.ok) return read
  return {
    ok: true,
    value: read.value.map((d) => ({ id: d.id, name: d.name })),
  }
}

/** A deep link into the admin UI on the address flagged for app connections, or null with why. */
export async function adminLink(
  client: HubClient,
  path: string,
): Promise<{ readonly url: string | null; readonly reason?: string }> {
  const link = await resolveLinkBase(client)
  if (link.base === null) {
    return {
      url: null,
      ...(link.reason !== undefined ? { reason: link.reason } : {}),
    }
  }
  return { url: `${link.base}${path}` }
}

export { readQuery, withHub }
export type { NoSessionResult, Read }
