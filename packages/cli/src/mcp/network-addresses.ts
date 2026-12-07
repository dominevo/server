/**
 * The Network page's address palette: which addresses the hub has (detected and
 * custom), which role each carries (App connections, Notification taps,
 * Internal, Public endpoint), and what the hub resolves for each role.
 *
 * `configure_network` reads it; `configure_network_set` adds or removes a
 * custom address and flags it for roles, through the same `local-network` cap
 * methods the page uses, behind the two-step confirm token. Before a public
 * endpoint changes, the passkeys that would stop working are COUNTED
 * (`user-passkeys.previewRpIdChange`): counts per user, never credential data.
 * Every answer names the docs page the advice rests on.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type DryRunOutcome, type GatedToolSpec, type HubClient } from '@dominevo/develop'
import { z } from 'zod'
import { ConfirmTokenSchema, adminGated, type AdminGatedResult } from './configure-common.js'
import type { McpContext, ToolTextResult } from './context.js'
import { readQuery, withHub, type NoSessionResult, type Read } from './ops-hub.js'
import { text } from './tool-result.js'

export const NETWORK_TOOL = 'configure_network'
export const NETWORK_SET_TOOL = 'configure_network_set'
export const NETWORK_DOCS_URL = 'https://dominevo.app/docs/network'
export const NETWORK_DOCS_BRIDGE = `${NETWORK_DOCS_URL}#when-the-hub-cannot-see-its-own-address`
export const NETWORK_DOCS_PUBLIC = `${NETWORK_DOCS_URL}#what-depends-on-the-public-endpoint`
const NETWORK_PAGE = '/system/network'

export const AddressRoleSchema = z.enum([
  'appConnections',
  'notificationTaps',
  'internal',
  'publicEndpoint',
])
export type AddressRole = z.infer<typeof AddressRoleSchema>

const RowSchema = z.looseObject({
  label: z.string(),
  baseUrl: z.string(),
  kind: z.string(),
  interfaceKind: z.string(),
  plausible: z.boolean(),
  detected: z.boolean(),
  custom: z.boolean(),
  flags: z.array(z.string()),
  inUse: z.array(z.string()),
  eligible: z.array(z.string()),
})
export type AddressRow = z.infer<typeof RowSchema>

const SingleRoleSchema = z.looseObject({
  flagged: z.string().nullable(),
  resolved: z.string().nullable(),
  source: z.string(),
})
const AppConnectionsSchema = z.looseObject({
  flagged: z.array(z.string()),
  resolved: z.array(z.string()),
  source: z.string(),
})

export const AddressBookSchema = z.looseObject({
  rows: z.array(RowSchema),
  roles: z.looseObject({
    appConnections: AppConnectionsSchema,
    notificationTaps: SingleRoleSchema,
    internal: SingleRoleSchema,
    publicEndpoint: SingleRoleSchema,
  }),
  appLinkHub: z.string().nullable(),
})
export type AddressBook = z.infer<typeof AddressBookSchema>

const PasskeyPreviewSchema = z.looseObject({
  candidateRpId: z.string(),
  users: z.array(z.looseObject({ userId: z.string(), orphaned: z.number(), unknown: z.number() })),
})

/** Counts only: how many passkeys a candidate public endpoint would strand. */
export type PasskeyImpact =
  | {
      readonly status: 'read'
      readonly candidateRpId: string
      readonly usersAffected: number
      /** Bound to another RP ID: they stop working. */
      readonly wouldStopWorking: number
      /** RP ID not recorded: they may stop working. */
      readonly mayStopWorking: number
      readonly docs: string
    }
  | { readonly status: 'unknown'; readonly reason: string; readonly docs: string }

export async function readPasskeyImpact(
  client: HubClient,
  publicEndpoint: string,
): Promise<PasskeyImpact> {
  const read = await readQuery(
    client,
    'userPasskeys.previewRpIdChange',
    { publicEndpoint },
    PasskeyPreviewSchema,
  )
  if (!read.ok) return { status: 'unknown', reason: read.reason, docs: NETWORK_DOCS_PUBLIC }
  return {
    status: 'read',
    candidateRpId: read.value.candidateRpId,
    usersAffected: read.value.users.length,
    wouldStopWorking: read.value.users.reduce((n, u) => n + u.orphaned, 0),
    mayStopWorking: read.value.users.reduce((n, u) => n + u.unknown, 0),
    docs: NETWORK_DOCS_PUBLIC,
  }
}

/**
 * The hub advertises only addresses a client outside the container cannot use:
 * every address that counts is a detected bridge address, and the operator has
 * added none of their own.
 */
export function bridgeOnly(book: AddressBook): boolean {
  const own = book.rows.filter((r) => r.kind !== 'loopback' && r.kind !== 'app-link')
  return own.length > 0 && own.every((r) => r.detected && !r.custom && r.interfaceKind === 'docker')
}

function summarize(book: AddressBook): Record<string, unknown> {
  return {
    rows: book.rows.map((r) => ({
      label: r.label,
      baseUrl: r.baseUrl,
      origin: r.custom ? (r.detected ? 'detected and custom' : 'custom') : 'detected',
      interfaceKind: r.interfaceKind,
      plausible: r.plausible,
      flaggedFor: r.flags,
      servesNow: r.inUse,
      canBeFlaggedFor: r.eligible,
    })),
    roles: {
      appConnections: book.roles.appConnections,
      notificationTaps: book.roles.notificationTaps,
      internal: book.roles.internal,
      publicEndpoint: book.roles.publicEndpoint,
    },
    appLinkHub: book.appLinkHub,
  }
}

export async function readNetwork(
  ctx: McpContext,
  args: { readonly previewPublicEndpoint?: string },
): Promise<Record<string, unknown> | NoSessionResult> {
  return withHub(ctx, async ({ client }) => {
    const book = await readQuery(client, 'localNetwork.getAddresses', {}, AddressBookSchema)
    if (!book.ok) {
      return {
        status: 'unavailable' as const,
        reason: book.reason,
        docs: NETWORK_DOCS_URL,
      }
    }
    const bridge = bridgeOnly(book.value)
    const impact =
      args.previewPublicEndpoint === undefined
        ? null
        : await readPasskeyImpact(client, args.previewPublicEndpoint)
    return {
      status: 'ok' as const,
      docs: NETWORK_DOCS_URL,
      ...summarize(book.value),
      bridgeOnly: bridge,
      ...(bridge
        ? {
            advice: `The hub advertises only a container address, which nothing outside the container can reach. Add the address people really use as a custom address and tick its roles (${NETWORK_DOCS_BRIDGE}); with ${NETWORK_SET_TOOL}, or by moving the hub to the host network (support_network_doctor proposes the compose change).`,
            docsForAdvice: NETWORK_DOCS_BRIDGE,
          }
        : {}),
      ...(impact === null ? {} : { passkeyImpactOfPublicEndpoint: impact }),
      next: `Change the palette with ${NETWORK_SET_TOOL}. A change of the public endpoint moves the passkey relying-party id: pass previewPublicEndpoint here to count the passkeys it would strand first (${NETWORK_DOCS_PUBLIC}).`,
    }
  })
}

export const NetworkSetArgsSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('add'),
    baseUrl: z.string().min(1),
    label: z.string().min(1).max(80),
    roles: z.array(AddressRoleSchema).optional(),
    acceptInsecureHttp: z.boolean().optional(),
  }),
  z.object({ action: z.literal('remove'), baseUrl: z.string().min(1) }),
  z.object({
    action: z.literal('set-role'),
    baseUrl: z.string().min(1).nullable(),
    role: AddressRoleSchema,
    enabled: z.boolean(),
    acceptInsecureHttp: z.boolean().optional(),
  }),
])
export type NetworkSetArgs = z.infer<typeof NetworkSetArgsSchema>

function origin(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

/** The addresses that lose `role` when `target` is flagged (enabled) or unflagged; null target resets the whole role. */
export function holdersLosing(
  book: AddressBook,
  role: AddressRole,
  target: string | null,
  enabled: boolean,
): string[] {
  const holders = book.rows.filter((r) => r.flags.includes(role)).map((r) => origin(r.baseUrl))
  if (target === null) return holders
  if (!enabled) return holders.filter((h) => h === target)
  return role === 'appConnections' ? [] : holders.filter((h) => h !== target)
}

function refuse(problem: string, extra: Record<string, unknown> = {}): DryRunOutcome {
  return { confirmable: false, describe: { problem, docs: NETWORK_DOCS_URL, ...extra } }
}

async function publicEndpointEffect(
  client: HubClient,
  candidate: string | null,
): Promise<Record<string, unknown>> {
  if (candidate === null) {
    return {
      publicEndpointBecomes: 'automatic',
      passkeyImpact: {
        status: 'unknown',
        reason: 'the automatic choice is only known once the roles are cleared',
        docs: NETWORK_DOCS_PUBLIC,
      },
    }
  }
  return {
    publicEndpointBecomes: candidate,
    passkeyImpact: await readPasskeyImpact(client, candidate),
  }
}

export function networkSetSpec(client: HubClient): GatedToolSpec<NetworkSetArgs> {
  return {
    tool: NETWORK_SET_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const book: Read<AddressBook> = await readQuery(
        client,
        'localNetwork.getAddresses',
        {},
        AddressBookSchema,
      )
      if (!book.ok) return refuse(book.reason)
      const target =
        args.action === 'set-role' && args.baseUrl === null ? null : origin(args.baseUrl ?? '')
      const row =
        target === null ? undefined : book.value.rows.find((r) => origin(r.baseUrl) === target)
      if (args.action === 'add') {
        const roles = args.roles ?? []
        if (
          roles.includes('publicEndpoint') &&
          target?.startsWith('http://') &&
          args.acceptInsecureHttp !== true
        ) {
          return refuse(
            'a public endpoint on plain http is refused unless acceptInsecureHttp is true; passkeys need https',
            { docs: NETWORK_DOCS_PUBLIC },
          )
        }
        return {
          confirmable: true,
          describe: {
            action: 'add a custom address',
            baseUrl: target,
            label: args.label,
            alreadyThere: row !== undefined,
            flagFor: roles,
            losingTheFlag: Object.fromEntries(
              roles
                .map((r) => [r, holdersLosing(book.value, r, target, true)] as const)
                .filter(([, h]) => h.length > 0),
            ),
            ...(roles.includes('publicEndpoint') && target !== null
              ? await publicEndpointEffect(client, target)
              : {}),
            docs: NETWORK_DOCS_BRIDGE,
            effect: `the address joins the Network page (${NETWORK_PAGE}); it serves exactly the roles it is flagged for`,
          },
        }
      }
      if (args.action === 'remove') {
        if (row === undefined || !row.custom) {
          return refuse(
            `${target ?? ''} is not a custom address; only custom addresses are removed`,
          )
        }
        return {
          confirmable: true,
          describe: {
            action: 'remove a custom address',
            baseUrl: target,
            rolesTurningAutomatic: row.flags,
            ...(row.flags.includes('publicEndpoint')
              ? await publicEndpointEffect(client, null)
              : {}),
            docs: NETWORK_DOCS_URL,
          },
        }
      }
      if (target !== null && row === undefined) {
        return refuse(
          `${target} is not a row of the address table: add it first with action "add"`,
          { rows: book.value.rows.map((r) => r.baseUrl) },
        )
      }
      if (row !== undefined && args.enabled && !row.eligible.includes(args.role)) {
        return refuse(`${row.baseUrl} cannot be flagged for ${args.role}`, {
          canBeFlaggedFor: row.eligible,
        })
      }
      if (
        args.role === 'publicEndpoint' &&
        args.enabled &&
        target?.startsWith('http://') &&
        args.acceptInsecureHttp !== true
      ) {
        return refuse(
          'a public endpoint on plain http is refused unless acceptInsecureHttp is true; passkeys need https',
          { docs: NETWORK_DOCS_PUBLIC },
        )
      }
      const losing = holdersLosing(book.value, args.role, target, args.enabled)
      return {
        confirmable: true,
        describe: {
          action:
            target === null
              ? `reset ${args.role} to automatic`
              : args.enabled
                ? 'flag an address for a role'
                : 'unflag an address for a role',
          baseUrl: target,
          role: args.role,
          currentlyFlagged: row?.flags ?? [],
          losingTheFlag: losing,
          ...(target === null
            ? {
                effect: `every address flagged for ${args.role} is unflagged and the hub chooses by itself`,
              }
            : {}),
          ...(args.role === 'publicEndpoint'
            ? await publicEndpointEffect(client, args.enabled && target !== null ? target : null)
            : {}),
          docs: args.role === 'publicEndpoint' ? NETWORK_DOCS_PUBLIC : NETWORK_DOCS_URL,
        },
      }
    },
    async execute(args) {
      if (args.action === 'add') {
        const added = origin(args.baseUrl)
        const book = await readQuery(client, 'localNetwork.getAddresses', {}, AddressBookSchema)
        const existed =
          book.ok && book.value.rows.some((r) => origin(r.baseUrl) === added && r.custom)
        await client.call('POST', 'localNetwork.addCustomAddress', {
          baseUrl: added,
          label: args.label,
        })
        const flagged: AddressRole[] = []
        for (const role of args.roles ?? []) {
          try {
            await client.call('POST', 'localNetwork.setAddressRole', {
              role,
              baseUrl: added,
              enabled: true,
              ...(args.acceptInsecureHttp === true ? { acceptInsecureHttp: true } : {}),
            })
            flagged.push(role)
          } catch (err) {
            const reason = err instanceof Error ? err.message : String(err)
            let rolledBack = false
            if (!existed) {
              try {
                await client.call('POST', 'localNetwork.removeCustomAddress', { baseUrl: added })
                rolledBack = true
              } catch {
                rolledBack = false
              }
            }
            throw new Error(
              `flagging ${added} for ${role} failed (${reason}); ${
                rolledBack
                  ? 'the new address was removed again, nothing was kept'
                  : `applied: the address ${existed ? 'already existed' : 'was added and could NOT be removed'}, flagged for ${flagged.join(', ') || 'no role'}`
              }`,
            )
          }
        }
        return { added, flaggedFor: flagged, docs: NETWORK_DOCS_URL }
      }
      if (args.action === 'remove') {
        await client.call('POST', 'localNetwork.removeCustomAddress', {
          baseUrl: origin(args.baseUrl),
        })
        return { removed: origin(args.baseUrl), docs: NETWORK_DOCS_URL }
      }
      await client.call('POST', 'localNetwork.setAddressRole', {
        role: args.role,
        baseUrl: args.baseUrl === null ? null : origin(args.baseUrl),
        enabled: args.enabled,
        ...(args.acceptInsecureHttp === true ? { acceptInsecureHttp: true } : {}),
      })
      return {
        role: args.role,
        baseUrl: args.baseUrl,
        enabled: args.enabled,
        docs: NETWORK_DOCS_URL,
      }
    },
  }
}

export async function networkSet(
  ctx: McpContext,
  args: NetworkSetArgs,
  confirmToken: string | undefined,
): Promise<AdminGatedResult> {
  return adminGated(ctx, networkSetSpec, args, confirmToken)
}

export function registerNetworkAddressTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    NETWORK_TOOL,
    `Read the Network page's address palette in full: every address the hub has (detected and custom), the roles flagged on each (App connections, Notification taps, Internal, Public endpoint), and per role the flagged address or "automatic" and the address resolved now. Says when the hub advertises only a container (bridge) address. Pass previewPublicEndpoint (a URL) to count, per candidate, the passkeys that would stop working if it became the public endpoint (counts only). Based on ${NETWORK_DOCS_URL}. Writes nothing.`,
    { previewPublicEndpoint: z.string().min(1).optional() },
    async ({ previewPublicEndpoint }): Promise<ToolTextResult> =>
      text(
        await readNetwork(
          ctx,
          previewPublicEndpoint === undefined ? {} : { previewPublicEndpoint },
        ),
      ),
  )
  server.tool(
    NETWORK_SET_TOOL,
    `Change the address palette: action "add" a custom address (baseUrl, label, optional roles to flag), "remove" a custom address, or "set-role" to flag/unflag an existing address for a role (baseUrl null with enabled false returns the role to automatic). Flagging the public endpoint moves the passkey relying-party id: the preview counts the passkeys it would strand, per candidate, before anything changes. Two steps: call without confirm_token for a preview and a one-shot token, then again with the SAME arguments and that token. Needs an admin login. See ${NETWORK_DOCS_URL}.`,
    {
      action: z.enum(['add', 'remove', 'set-role']),
      baseUrl: z.string().min(1).nullable().optional(),
      label: z.string().min(1).max(80).optional(),
      roles: z.array(AddressRoleSchema).optional(),
      role: AddressRoleSchema.optional(),
      enabled: z.boolean().optional(),
      acceptInsecureHttp: z.boolean().optional(),
      confirm_token: ConfirmTokenSchema,
    },
    async ({ confirm_token, ...raw }): Promise<ToolTextResult> => {
      const parsed = NetworkSetArgsSchema.safeParse(raw)
      if (!parsed.success) {
        return text({
          status: 'refused',
          reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
          docs: NETWORK_DOCS_URL,
        })
      }
      return text(await networkSet(ctx, parsed.data, confirm_token))
    },
  )
}
