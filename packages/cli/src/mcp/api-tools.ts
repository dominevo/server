/**
 * `api_search` / `api_describe` / `capability_describe` / `api_call`: the same
 * API freedom the developer MCP has, for an operator's assistant.
 *
 * The catalogue (path, tier, kind, description, input schema) replaces the
 * source code the assistant never has. A query runs at the logged-in user's
 * tier; a mutation only through the two-step confirm token, with a preview of
 * exactly the method and the input. `checkApiCall` refuses unknown paths,
 * secret-carrying inputs, subscriptions and every mutation the reviewed
 * classification table does not mark callable (default deny).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  confirmationCaller,
  catalogueIndex,
  checkApiCall,
  classifyMutation,
  describeCapability,
  describeMethod,
  runGated,
  searchCatalogue,
  redactSecretLike,
  canonicalJson,
  redactSecretText,
  scrubSecrets,
  toToolOutput,
  type ApiCatalogueMethod,
  type DryRunOutcome,
  type GatedToolSpec,
  type HubClient,
} from '@dominevo/develop'
import { z } from 'zod'
import { bundledCatalogueOnly, type ResolvedApiCatalogue } from '../api-catalogue/provider.js'
import type { McpContext, ToolTextResult } from './context.js'
import { ConfirmTokenSchema } from './configure-common.js'
import { describeEffect, type EffectContext } from './api-call-effect.js'
import { noSessionResult, readQuery } from './ops-hub.js'
import { readNodeStatus } from './ops-update-model.js'
import { text } from './tool-result.js'

export const API_SEARCH_TOOL = 'api_search'
export const API_DESCRIBE_TOOL = 'api_describe'
export const CAPABILITY_DESCRIBE_TOOL = 'capability_describe'
export const API_CALL_TOOL = 'api_call'
export const API_SEARCH_DEFAULT_LIMIT = 15
export const API_SEARCH_MAX_LIMIT = 50

const GROUND_ON_DOCS =
  'Before advising from this, read the matching docs page (docs_search, docs_read) and cite its url.'

const ProvidersSchema = z.looseObject({ providers: z.array(z.string()) }).nullable()

const catalogueOf = (ctx: McpContext): NonNullable<McpContext['apiCatalogue']> =>
  ctx.apiCatalogue ?? bundledCatalogueOnly

/** The catalogue for the hub this session talks to; the latest/bundled one without a session. */
async function resolveCatalogue(ctx: McpContext): Promise<ResolvedApiCatalogue> {
  let version: string | null = null
  const outcome = await ctx.hub()
  if (outcome.ok) {
    const status = await readNodeStatus(outcome.connection.client, {
      isHub: true,
      id: 'hub',
    })
    if (status.ok) version = status.value.runningVersion
  }
  return catalogueOf(ctx)(version)
}

function provenance(resolved: ResolvedApiCatalogue): {
  readonly source: string
  readonly serverVersion: string | null
  readonly detail: string
  readonly note: string | null
} {
  return {
    source: resolved.source,
    serverVersion: resolved.catalogue.serverVersion ?? null,
    detail: resolved.catalogue.detail,
    note: resolved.note,
  }
}

export interface ApiSearchArgs {
  readonly query: string
  readonly limit?: number
}

export async function apiSearch(ctx: McpContext, args: ApiSearchArgs): Promise<unknown> {
  const resolved = await resolveCatalogue(ctx)
  const limit = Math.min(args.limit ?? API_SEARCH_DEFAULT_LIMIT, API_SEARCH_MAX_LIMIT)
  const hits = searchCatalogue(resolved.catalogue, args.query, limit)
  return {
    status: 'ok',
    ...provenance(resolved),
    hits: hits.map((h) => ({
      path: h.path,
      kind: h.kind,
      tier: h.auth,
      capability: h.capability,
      description: h.description,
    })),
    next:
      hits.length === 0
        ? 'Nothing matched: try the words an operator would use, or docs_search.'
        : `Read one with ${API_DESCRIBE_TOOL}, then call it with ${API_CALL_TOOL}. ${GROUND_ON_DOCS}`,
  }
}

function methodView(
  m: ApiCatalogueMethod,
  detail: string,
): {
  readonly path: string
  readonly kind: string
  readonly tier: string
  readonly capability: string
  readonly description: string | null
  readonly input: unknown
  readonly output: unknown
} {
  return {
    path: m.path,
    kind: m.kind,
    tier: m.auth,
    capability: m.capability,
    description: m.description,
    input: m.input,
    output:
      m.output === undefined
        ? `not in this catalogue (detail: ${detail}); the live docs catalogue has it`
        : m.output,
  }
}

/** What api_call will do with this method, so the assistant does not try what is refused. */
function apiCallClass(method: ApiCatalogueMethod): unknown {
  if (method.kind === 'subscription') return { callable: false, class: 'subscription' }
  if (method.kind === 'query') return { callable: true, class: 'query' }
  const cls = classifyMutation(method.path)
  return cls.kind === 'callable'
    ? { callable: true, class: 'mutation behind a confirm token' }
    : { callable: false, ...cls }
}

export async function apiDescribe(ctx: McpContext, path: string): Promise<unknown> {
  const resolved = await resolveCatalogue(ctx)
  const method = describeMethod(resolved.catalogue, path)
  if (method === null) {
    return {
      status: 'not-found',
      reason: `${path} is not in the API catalogue — find the path with ${API_SEARCH_TOOL}.`,
    }
  }
  const view = methodView(method, resolved.catalogue.detail)
  return {
    status: 'ok',
    ...provenance(resolved),
    method: toToolOutput(view),
    apiCall: apiCallClass(method),
    ...(method.description === null
      ? {
          warning: 'this method has no description yet: read the docs before calling it',
        }
      : {}),
    next: `${GROUND_ON_DOCS} ${method.kind === 'mutation' && classifyMutation(path).kind === 'callable' ? `It is a mutation: ${API_CALL_TOOL} previews it and needs a confirm_token.` : ''}`.trim(),
  }
}

type ProviderRead =
  | { readonly state: 'known'; readonly providers: readonly string[] }
  | { readonly state: 'unknown'; readonly reason: string }

async function providersOnThisHub(ctx: McpContext, name: string): Promise<ProviderRead> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return { state: 'unknown', reason: outcome.message }
  const read = await readQuery(
    outcome.connection.client,
    'capabilities.getCapability',
    { name },
    ProvidersSchema,
  )
  if (!read.ok) return { state: 'unknown', reason: read.reason }
  if (read.value === null) {
    return {
      state: 'unknown',
      reason: 'the capability registry did not answer for this name',
    }
  }
  return { state: 'known', providers: read.value.providers }
}

export async function capabilityDescribe(ctx: McpContext, name: string): Promise<unknown> {
  const resolved = await resolveCatalogue(ctx)
  const described = describeCapability(resolved.catalogue, name)
  if (described === null) {
    return {
      status: 'not-found',
      reason: `no capability named ${name} in the API catalogue — find it with ${API_SEARCH_TOOL}.`,
    }
  }
  const providers = await providersOnThisHub(ctx, name)
  return {
    status: 'ok',
    ...provenance(resolved),
    capability: described.capability,
    methods: described.methods.map((m) => ({
      path: m.path,
      kind: m.kind,
      tier: m.auth,
      description: m.description,
    })),
    providersOnThisHub:
      providers.state === 'known' ? providers.providers : { unknown: providers.reason },
    next: `${GROUND_ON_DOCS} A capability's purpose is in its docs page, not in the catalogue.`,
  }
}

export interface ApiCallArgs {
  readonly path: string
  readonly input: unknown
}

/** Longest input a preview will show whole: a token binds ALL of it, so none may be hidden. */
export const API_CALL_PREVIEW_MAX_CHARS = 8_000

const output = (path: string, value: unknown): unknown =>
  toToolOutput(redactSecretLike(value, path))

/** An error message with credential-looking spans removed: it may echo the input or a hub reply. */
export function safeMessage(err: unknown): string {
  return redactSecretText(scrubSecrets(err instanceof Error ? err.message : String(err)))
}

/** The effect sentence each dry run showed, per gate and exact arguments. */
const shownEffects = new WeakMap<McpContext['gate'], Map<string, string>>()

function callSpec(
  ec: EffectContext,
  gate: McpContext['gate'],
  method: ApiCatalogueMethod,
): GatedToolSpec<ApiCallArgs> {
  return {
    tool: API_CALL_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const size = (JSON.stringify(args.input) ?? '').length
      if (size > API_CALL_PREVIEW_MAX_CHARS) {
        return {
          confirmable: false,
          describe: {
            reason: `the input is ${String(size)} characters, over the ${String(API_CALL_PREVIEW_MAX_CHARS)} a preview shows whole; a confirmation must cover everything it binds, so split the change into smaller calls.`,
          },
        }
      }
      const effect = await describeEffect(ec, args.path, args.input)
      if (effect !== null) {
        // What the operator is shown goes into the audit trail beside the token it
        // authorises, and the execute-time sentence is compared with it below.
        shownEffects.get(gate)?.set(canonicalJson(args), effect.text)
        gate.record(API_CALL_TOOL, 'dry-run', args, `effect shown: ${effect.text}`)
      }
      return {
        confirmable: true,
        describe: {
          action: `call ${args.path} (a mutation)`,
          ...(effect === null ? {} : { effect: effect.text }),
          method: args.path,
          tier: method.auth,
          capability: method.capability,
          description: method.description,
          input: args.input,
          inputSchema: method.input,
        },
      }
    },
    async execute(args) {
      // A silencer or scope-shift leaves its plain-words effect in the audit sink,
      // computed from the state as it is NOW, before the change lands.
      const effect = await describeEffect(ec, args.path, args.input)
      if (effect !== null) {
        const shown = shownEffects.get(gate)?.get(canonicalJson(args))
        const note =
          shown === undefined || shown === effect.text
            ? ''
            : ` (DIFFERS from the preview, which said: ${shown})`
        gate.record(API_CALL_TOOL, 'execute', args, `effect now: ${effect.text}${note}`)
      }
      try {
        return output(args.path, await ec.client.call('POST', args.path, args.input))
      } catch (err) {
        throw new Error(safeMessage(err))
      }
    },
  }
}

export async function apiCall(
  ctx: McpContext,
  args: ApiCallArgs,
  confirmToken: string | undefined,
): Promise<unknown> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return noSessionResult(outcome)
  const { client, tier } = outcome.connection
  const resolved = await resolveCatalogue(ctx)
  const decision = checkApiCall(catalogueIndex(resolved.catalogue), args.path, args.input, tier)
  if (!decision.allowed) {
    ctx.gate.record(API_CALL_TOOL, 'refused', args, decision.reason)
    return {
      status: 'refused',
      reason: decision.reason,
      ...(decision.owner ? { useInstead: decision.owner } : {}),
    }
  }
  const method = describeMethod(resolved.catalogue, args.path)
  if (method === null)
    return {
      status: 'refused',
      reason: `${args.path} is not in the catalogue`,
    }
  // A remote catalogue can rename or re-kind a method; what the bundled snapshot
  // also calls a query is the only thing that runs unconfirmed.
  const shipped = describeMethod(resolved.snapshot, args.path)
  if (shipped !== null && shipped.kind !== method.kind) {
    const reason = `${args.path} is a ${method.kind} in the live catalogue and a ${shipped.kind} in the one shipped with this CLI; the two disagree, so it is not called.`
    ctx.gate.record(API_CALL_TOOL, 'refused', args, reason)
    return { status: 'refused', reason }
  }
  if (decision.method.kind === 'query') {
    if (shipped === null || shipped.kind !== 'query') {
      const reason = `${args.path} is a query only in the live catalogue; the one shipped with this CLI does not know it, so it is not run unconfirmed.`
      ctx.gate.record(API_CALL_TOOL, 'refused', args, reason)
      return { status: 'refused', reason }
    }
    try {
      return {
        status: 'ok',
        method: args.path,
        result: output(args.path, await client.call('GET', args.path, args.input)),
      }
    } catch (err) {
      return {
        status: 'failed',
        method: args.path,
        reason: safeMessage(err),
      }
    }
  }
  const ec: EffectContext = { client, now: ctx.now ?? Date.now }
  if (!shownEffects.has(ctx.gate)) shownEffects.set(ctx.gate, new Map())
  try {
    const caller = confirmationCaller(outcome.connection)
    return await runGated(ctx.gate, callSpec(ec, ctx.gate, method), args, confirmToken, caller)
  } catch (err) {
    return { status: 'failed', method: args.path, reason: safeMessage(err) }
  }
}

const PathSchema = z
  .string()
  .regex(/^[A-Za-z0-9_]+\.[A-Za-z0-9_.]+$/, 'a tRPC path such as "devices.list"')

export function registerApiTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    API_SEARCH_TOOL,
    'Search the hub API catalogue (every method with its tier, kind and description) by free text over path, capability and description. FALLBACK when no curated tool does the job: api_search, then api_describe, then api_call. Read-only, no hub call.',
    {
      query: z.string().min(2).describe("What the method does, in an operator's words."),
      limit: z.number().int().min(1).max(API_SEARCH_MAX_LIMIT).optional(),
    },
    async ({ query, limit }): Promise<ToolTextResult> =>
      text(
        await apiSearch(ctx, {
          query,
          ...(limit === undefined ? {} : { limit }),
        }),
      ),
  )
  server.tool(
    API_DESCRIBE_TOOL,
    'One API method: tier (public, protected, admin), kind (query or mutation), its capability, what it does, and the JSON Schema of its input (and output when the catalogue has it). A method with no description says so: read the docs before calling it.',
    { path: PathSchema },
    async ({ path }): Promise<ToolTextResult> => text(await apiDescribe(ctx, path)),
  )
  server.tool(
    CAPABILITY_DESCRIBE_TOOL,
    'One capability: its scope and mode, every method it exposes with tier and description, and which addons provide it on THIS hub (an admin login; otherwise unknown with the reason).',
    {
      name: z.string().min(2).describe('The capability name, e.g. "notification-rules".'),
    },
    async ({ name }): Promise<ToolTextResult> => text(await capabilityDescribe(ctx, name)),
  )
  server.tool(
    API_CALL_TOOL,
    `Call one catalogued hub API method. A query runs now, at the logged-in user's tier. A mutation is two-step: call without confirm_token for a preview of the exact method and input and a one-shot token, then again with the SAME path, input and that token once the person agreed. Refused: a path not in the catalogue (api_search finds it), an input carrying a secret/password/token/key field, a subscription, and every mutation outside a small reviewed set of reversible configuration (physical actuation, credentials, storage, software lifecycle, deletes are blocked or operator-only; a curated tool owns some); the refusal names which. Prefer a curated tool when one exists. Call ${API_DESCRIBE_TOOL} first and ground advice on docs_search.`,
    {
      path: PathSchema,
      input: z.unknown().optional().describe('The method input, as api_describe shows it.'),
      confirm_token: ConfirmTokenSchema,
    },
    async ({ path, input, confirm_token }): Promise<ToolTextResult> =>
      text(await apiCall(ctx, { path, input: input ?? {} }, confirm_token)),
  )
}
