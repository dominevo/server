/**
 * `configure_secret_request` / `configure_secret_apply` (D1143): a secret reaches the hub without
 * entering the conversation. The request opens a local 0600 file for the user to paste into; the apply
 * reads it and writes the value through the door the admin UI uses for that field.
 *
 * The value exists only as a local inside `executeApply`. Nothing a tool returns, the gate audits or an
 * error carries is built from it: a failed write answers with the hub's code and status and a fixed
 * sentence, never the hub's own message (it may repeat the request).
 *
 * Only an integration instance is offered. A device secret goes through `deviceManager.updateConfig`,
 * which is not the admin UI's device door (D787, `applyGroupPatch`), so it is pointed at the admin UI.
 */
import {
  HubHttpError,
  HubRpcError,
  runGated,
  type DryRunOutcome,
  type GatedResult,
  type GatedToolSpec,
  type HubClient,
} from '@dominevo/develop'
import { devicePath } from '@dominevo/types'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { formFields, type FormField } from './configure-support.js'
import type { McpContext, ToolTextResult } from './context.js'
import { resolveLinkBase } from './ops-events.js'
import { noSessionResult, readQuery, type NoSessionResult } from './ops-hub.js'
import {
  DropDirectoryError,
  SecretDropStore,
  type SecretDrop,
  type SecretTarget,
} from './secret-drop.js'
import { text } from './tool-result.js'

export const SECRET_REQUEST_TOOL = 'configure_secret_request'
export const SECRET_APPLY_TOOL = 'configure_secret_apply'

export interface SecretRequestArgs {
  readonly kind: 'instance' | 'device'
  readonly addonId?: string
  readonly instanceId?: string
  readonly deviceId?: number
  readonly field: string
}

export interface SecretApplyArgs {
  readonly dropId: string
}

/** What apply says about the file. Never the value, its length or a hash. */
export type ApplyOutcome = 'set' | 'empty' | 'unreadable' | 'rejected'

export interface ApplyResult {
  readonly outcome: ApplyOutcome
  readonly field: string
  readonly entry: string
  /** Why, in words that cannot contain the value; absent for `set`. */
  readonly reason?: string
}

interface RefusedResult {
  readonly status: 'refused'
  readonly reason: string
}

/** One store per process wiring: the context, or its drop options when it carries them (a copy of the context shares them). */
const stores = new WeakMap<object, SecretDropStore>()

function storeOf(ctx: McpContext): SecretDropStore {
  const key = ctx.secretDrop ?? ctx
  const known = stores.get(key)
  if (known !== undefined) return known
  const made = new SecretDropStore(ctx.secretDrop ?? {})
  stores.set(key, made)
  return made
}

/**
 * Why a write that carried a secret failed, without the hub's message: it can repeat the request body.
 * The code and the HTTP status say enough to act on; the rest is in the hub's own log.
 */
export function rejectionReason(err: unknown): string {
  const fixed =
    'the hub refused the write; its message is not shown because the request carried a secret'
  if (err instanceof HubRpcError) return `${fixed} (${err.code ?? 'error'}, HTTP ${err.status})`
  if (err instanceof HubHttpError) return `${fixed} (HTTP ${err.status})`
  return fixed
}

function targetOf(args: SecretRequestArgs): SecretTarget | string {
  if (args.addonId === undefined || args.instanceId === undefined) {
    return 'an instance secret needs addonId and instanceId'
  }
  return {
    kind: 'instance',
    addonId: args.addonId,
    instanceId: args.instanceId,
  }
}

function entryLabelOf(target: SecretTarget): string {
  return `instance "${target.instanceId}" of addon "${target.addonId}"`
}

/** The form the admin UI draws for this instance, read from the hub; null when it cannot be read. */
async function formOf(
  client: HubClient,
  target: SecretTarget,
): Promise<readonly FormField[] | null> {
  const read = await readQuery(
    client,
    'integrationInstances.instanceFormSchema',
    { addonId: target.addonId, id: target.instanceId },
    z.unknown(),
  )
  return read.ok ? formFields(read.value) : null
}

export interface SecretRequestResult {
  readonly status: 'ok'
  readonly dropId: string
  /** True when the default editor was launched. */
  readonly opened: boolean
  /** Only when nothing could be opened: the user has to find the file. Absent when the editor opened it. */
  readonly path?: string
  readonly expiresAt: string
  readonly entry: string
  readonly field: string
  readonly next: string
}

export async function requestSecret(
  ctx: McpContext,
  args: SecretRequestArgs,
): Promise<SecretRequestResult | RefusedResult | NoSessionResult> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return noSessionResult(outcome)
  const { connection } = outcome
  if (connection.tier !== 'admin') {
    return {
      status: 'refused',
      reason: connection.adminHint ?? 'this credential is not admin-scoped',
    }
  }
  if (args.kind === 'device') {
    const base = await resolveLinkBase(connection.client)
    const where =
      args.deviceId === undefined || base.base === null
        ? 'the device page in the admin UI'
        : `${base.base}${devicePath(args.deviceId)}`
    return {
      status: 'refused',
      reason: `a device secret is not set from here yet: set this one in the admin UI: ${where}`,
    }
  }
  const target = targetOf(args)
  if (typeof target === 'string') return { status: 'refused', reason: target }
  const fields = await formOf(connection.client, target)
  if (fields === null) {
    return {
      status: 'refused',
      reason: `the form of ${entryLabelOf(target)} could not be read`,
    }
  }
  const field = fields.find((f) => f.key === args.field)
  if (field === undefined || !field.secret) {
    const secrets = fields.filter((f) => f.secret).map((f) => f.key)
    return {
      status: 'refused',
      reason: `"${args.field}" is not a secret field of ${entryLabelOf(target)} (secret fields: ${secrets.join(', ') || 'none'})`,
    }
  }
  const store = storeOf(ctx)
  let drop: SecretDrop
  try {
    drop = await store.create({
      hub: connection.server,
      target,
      field: field.key,
      fieldLabel: field.label,
      entryLabel: entryLabelOf(target),
      multiline: field.type === 'textarea',
    })
  } catch (err) {
    if (err instanceof DropDirectoryError) return { status: 'refused', reason: err.message }
    throw err
  }
  const opened = await store.open(drop.path)
  return {
    status: 'ok',
    dropId: drop.id,
    opened,
    path: drop.path,
    expiresAt: new Date(drop.expiresAt).toISOString(),
    entry: drop.entryLabel,
    field: drop.field,
    next: `${opened ? `The file ${drop.path} was opened in your editor` : `No editor could be launched; open ${drop.path} yourself`}: paste the value below the marker line and save the file. Then call ${SECRET_APPLY_TOOL} with this dropId. The value never passes through this conversation.`,
  }
}

function writeCall(
  drop: SecretDrop,
  value: string,
): { readonly path: string; readonly input: unknown } {
  const target = drop.target
  return {
    path: 'integrationInstances.updateInstance',
    input: {
      addonId: target.addonId,
      id: target.instanceId,
      values: { [drop.field]: value },
    },
  }
}

function applySpec(
  client: HubClient,
  store: SecretDropStore,
  drop: SecretDrop,
): GatedToolSpec<SecretApplyArgs> {
  const entry = drop.entryLabel
  return {
    tool: SECRET_APPLY_TOOL,
    async dryRun(): Promise<DryRunOutcome> {
      const read = await store.read(drop)
      return {
        confirmable: read.state === 'filled',
        describe: {
          action: 'write a secret to the hub',
          hub: drop.hub,
          entry,
          field: drop.field,
          file:
            read.state === 'unreadable'
              ? { state: read.state, reason: read.reason }
              : { state: read.state },
          ...(read.state === 'empty'
            ? {
                note: 'The file still holds only the template: paste the value below the marker line, save, and call again.',
              }
            : {}),
        },
      }
    },
    async execute(): Promise<ApplyResult> {
      const read = await store.read(drop)
      if (read.state === 'empty') {
        return {
          outcome: 'empty',
          field: drop.field,
          entry,
          reason: 'nothing was pasted; the file is kept until it expires',
        }
      }
      if (read.state === 'unreadable') {
        return {
          outcome: 'unreadable',
          field: drop.field,
          entry,
          reason: read.reason,
        }
      }
      const call = writeCall(drop, read.value)
      try {
        await client.call('POST', call.path, call.input)
      } catch (err) {
        return {
          outcome: 'rejected',
          field: drop.field,
          entry,
          reason: rejectionReason(err),
        }
      }
      await store.discard(drop.id)
      return { outcome: 'set', field: drop.field, entry }
    },
  }
}

export async function applySecret(
  ctx: McpContext,
  args: SecretApplyArgs,
  confirmToken: string | undefined,
): Promise<GatedResult | RefusedResult | NoSessionResult> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return noSessionResult(outcome)
  const { connection } = outcome
  const store = storeOf(ctx)
  const drop = await store.get(args.dropId)
  if (drop === undefined) {
    return {
      status: 'refused',
      reason: 'unknown or expired secret drop; request a new one',
    }
  }
  // A drop answers to the hub and session it was requested on: anywhere else it is destroyed.
  if (connection.server !== drop.hub || connection.tier !== 'admin') {
    await store.discard(drop.id)
    return {
      status: 'refused',
      reason:
        'this secret drop belongs to another hub or session; it was deleted. Request a new one.',
    }
  }
  return runGated(ctx.gate, applySpec(connection.client, store, drop), args, confirmToken)
}

export function registerSecretDropTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    SECRET_REQUEST_TOOL,
    'Ask for a secret field (a webhook URL, a password, a key) WITHOUT typing it here. Creates a private local file (0600) and returns its absolute path as `path`; it also tries to open it in your editor and says `opened: true` only when one was launched (a terminal or headless session opens nothing: open the path yourself). Paste the value below the marker line, save, then call configure_secret_apply with the returned dropId. The assistant never sees the value. Input: { kind: "instance" | "device", addonId, instanceId, field } — for a notification target use kind="instance", addonId = its notifier addon (e.g. "notifiers"), instanceId = the target id (from configure_notification_targets), field = the secret field key (e.g. "url"). kind="device" (with deviceId) is answered with the admin UI page to use, a device secret is not set from here. Needs an admin `dominevo login`.',
    {
      kind: z
        .enum(['instance', 'device'])
        .describe(
          '"instance" for an addon instance such as a notification target (needs addonId + instanceId); "device" for a device secret (needs deviceId; answered with the admin UI page).',
        ),
      addonId: z
        .string()
        .min(1)
        .optional()
        .describe('kind=instance: the addon that owns the instance, e.g. "notifiers".'),
      instanceId: z
        .string()
        .min(1)
        .optional()
        .describe('kind=instance: the instance id, e.g. the id of a notification target.'),
      deviceId: z.number().int().optional().describe('kind=device: the numeric device id.'),
      field: z
        .string()
        .min(1)
        .describe('The key of a secret field of that entry, e.g. "url" for a webhook target.'),
    },
    async (args): Promise<ToolTextResult> => text(await requestSecret(ctx, args)),
  )
  server.tool(
    SECRET_APPLY_TOOL,
    'Send the value pasted into the file of configure_secret_request to the hub. Two steps: call without confirm_token for a preview (it says whether the file is filled, never what is in it) and a one-shot token, then again with the SAME arguments and that token. The answer is only set, empty, unreadable or rejected.',
    { dropId: z.string().min(1), confirm_token: z.string().optional() },
    async ({ dropId, confirm_token }): Promise<ToolTextResult> =>
      text(await applySecret(ctx, { dropId }, confirm_token)),
  )
}
