/**
 * `mcp.*` — the MCP tool catalog the hub serves (planning#1392).
 *
 *   listTools   the cap methods that declare `mcp:` beside themselves, each with
 *               its tool name, description, effect and input JSON Schema —
 *               ONLY the ones the CALLER may call. A client never shows a tool
 *               the hub would refuse, and a new tool is a new backend method:
 *               zero client code.
 *   functionsFor, callFor   the light tools and their calls for an ADDON of the hub that is
 *               answering a person (planning#1665), as that person: reads, and proposals a person
 *               confirms in the app (D1294). A proposal, and a read declared `appOnly`, is offered
 *               nowhere else: `listTools` leaves it out, because its clients have no card.
 *
 * `listTools` is open to any authenticated session on purpose: the filter is `callableBy`, the
 * same gate `apiCatalog.list` marks each method with, and the real call is
 * authorized again by the method's own procedure. A `per-device` method is
 * listed (its device is named by the input, and decided there).
 */
import {
  type HomeChangeSaid,
  type JsonSchemaDocument,
  McpCallForInputSchema,
  type McpCallForOutput,
  McpCallForOutputSchema,
  McpFunctionsForOutputSchema,
  METHOD_MCP_TOOLS,
  type McpFunctionsForOutput,
  type McpToolDecl,
  type McpToolEntry,
  type McpToolListOutput,
} from '@dominevo/types'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import type { PersonTickets } from '../../auth/person-tickets.js'
import { resolveInvoker } from '../trpc/procedure-invoker.js'
import type { AuthenticatedAgent, TrpcContext } from '../trpc/trpc.context.js'
import {
  adminProcedure,
  procedureTierOf,
  protectedProcedure,
  trpcRouter,
} from '../trpc/trpc.middleware.js'
import { buildApiCatalog, inputSchemaOf, procedureShapeOf } from './api-catalog.js'
import { callableBy, type ProcedureSource } from './api-catalog.router.js'
import { withoutBlanks } from './blank-arguments.js'

/** A `read` tool is a query, a `write` or `propose` tool a mutation; anything else is never offered. */
function effectMatchesKind(decl: McpToolDecl, kind: string): boolean {
  return decl.effect === 'read' ? kind === 'query' : kind === 'mutation'
}

/** The cap's other method, by the router key of `path` (`deviceManager.setName` + `getDevice`). */
function siblingPath(path: string, method: string): string {
  return `${path.slice(0, path.lastIndexOf('.'))}.${method}`
}

/** The input schema as the assistant sees it: the omitted fields are neither offered nor required. */
function withoutFields(schema: JsonSchemaDocument, omit: readonly string[]): JsonSchemaDocument {
  if (omit.length === 0) return schema
  const { properties, required, ...rest } = schema
  const kept = Object.fromEntries(
    Object.entries(properties ?? {}).filter(([name]) => !omit.includes(name)),
  )
  const keptRequired = Array.isArray(required)
    ? required.filter((name) => typeof name === 'string' && !omit.includes(name))
    : []
  return {
    ...rest,
    properties: kept,
    ...(keptRequired.length > 0 ? { required: keptRequired } : {}),
  }
}

/** What `functionsFor` and `callFor` need; without tickets both answer `gone`. */
export interface McpPersonDeps {
  readonly tickets?: PersonTickets
  /** A caller of the served router with this context; its shape is only known at run time. */
  readonly callerAs?: (ctx: TrpcContext) => unknown
  /** What became of the changes proposed to a person a moment ago. */
  readonly changesOf?: (userId: string) => readonly HomeChangeSaid[]
}

/** The hub's own process or one of its runners: no request behind it, no other node's name. */
function assertHubItself(ctx: TrpcContext): void {
  if (ctx.req === undefined && ctx.user?.id === 'mesh') return
  throw new TRPCError({ code: 'FORBIDDEN', message: 'Only an addon of the hub asks this' })
}

const REFUSED_CODES: ReadonlySet<string> = new Set(['FORBIDDEN', 'UNAUTHORIZED'])

/** How a call ended, without the error's own words: they may quote what was asked. */
function endedWith(error: unknown): McpCallForOutput {
  if (!(error instanceof TRPCError)) return { status: 'failed' }
  if (REFUSED_CODES.has(error.code)) return { status: 'refused' }
  if (error.code !== 'BAD_REQUEST' || !(error.cause instanceof z.ZodError)) {
    return { status: 'failed' }
  }
  const fields = error.cause.issues.map((issue) => String(issue.path[0] ?? 'arguments'))
  return { status: 'bad-arguments', fields: [...new Set(fields)] }
}

interface Declared {
  readonly tool: McpToolEntry
  /** What the caller must be able to call: the method, and its preview when it has one. */
  readonly needs: readonly Parameters<typeof callableBy>[1][]
  /** Its answer is a card of the Chat app: a client outside it has nothing to show it with. */
  readonly appOnly: boolean
}

function declaredTools(
  procedures: ReturnType<ProcedureSource>,
  tools: Readonly<Record<string, McpToolDecl>>,
): readonly Declared[] {
  const catalog = buildApiCatalog(procedures, procedureTierOf)
  const byPath = new Map(catalog.map((entry) => [entry.path, entry]))
  const out: Declared[] = []
  for (const entry of catalog) {
    const decl = tools[entry.path]
    if (decl === undefined || !effectMatchesKind(decl, entry.kind)) continue
    const omit = decl.omit ?? []
    const preview = decl.preview === undefined ? null : siblingPath(entry.path, decl.preview.method)
    const previewEntry = preview === null ? undefined : byPath.get(preview)
    if (preview !== null && previewEntry?.kind !== 'query') continue
    const shape = procedureShapeOf(procedures[entry.path])
    const schema = shape === null ? null : inputSchemaOf(shape).schema
    out.push({
      needs: previewEntry === undefined ? [entry] : [entry, previewEntry],
      appOnly: decl.appOnly === true || decl.effect === 'propose',
      tool: {
        tool: decl.tool,
        path: entry.path,
        description: entry.description,
        effect: decl.effect,
        toolset: decl.toolset,
        ...(decl.data !== undefined ? { data: decl.data } : {}),
        inputSchema: schema === null ? null : withoutFields(schema, omit),
        preview,
        omit: [...omit],
      },
    })
  }
  return out.toSorted((a, b) => a.tool.tool.localeCompare(b.tool.tool))
}

export function createMcpToolsRouter(
  getProcedures: ProcedureSource,
  person: McpPersonDeps = {},
  tools: Readonly<Record<string, McpToolDecl>> = METHOD_MCP_TOOLS,
) {
  /** Every declared tool, whoever asks. Built once for the procedures served: they do not change. */
  let built: {
    readonly of: ReturnType<ProcedureSource>
    readonly tools: readonly Declared[]
  } | null = null
  const declared = (): readonly Declared[] => {
    const procedures = getProcedures()
    if (built?.of !== procedures)
      built = { of: procedures, tools: declaredTools(procedures, tools) }
    return built.tools
  }

  /** The ones `user` may call now, sorted by name. Decided at every call, never kept. */
  const callableOf = (user: AuthenticatedAgent): readonly Declared[] =>
    // A write tool's dry run reads its preview as the same caller: one it cannot read is no tool.
    declared().filter(({ needs }) => needs.every((entry) => callableBy(user, entry) !== 'no'))

  /** What an assistant may use for a person: the light set only, and nothing that writes. */
  const functionsOf = (user: AuthenticatedAgent): McpToolEntry[] =>
    callableOf(user)
      .map(({ tool }) => tool)
      .filter((entry) => entry.data !== undefined && entry.effect !== 'write')

  return trpcRouter({
    listTools: protectedProcedure.query(
      ({ ctx }): McpToolListOutput => ({
        tools: callableOf(ctx.user)
          .filter(({ appOnly }) => !appOnly)
          .map(({ tool }) => tool),
      }),
    ),

    functionsFor: adminProcedure
      .input(z.object({ ticket: z.string().min(1).max(200) }))
      .output(McpFunctionsForOutputSchema)
      .mutation(async ({ ctx, input }): Promise<McpFunctionsForOutput> => {
        assertHubItself(ctx)
        const asPerson = (await person.tickets?.personOf(input.ticket)) ?? null
        if (asPerson === null || asPerson.user === null) return { status: 'gone' }
        return {
          status: 'ok',
          tools: functionsOf(asPerson.user),
          changes: [...(person.changesOf?.(asPerson.user.id) ?? [])],
        }
      }),

    callFor: adminProcedure
      .input(McpCallForInputSchema)
      .output(McpCallForOutputSchema)
      .mutation(async ({ ctx, input }): Promise<McpCallForOutput> => {
        assertHubItself(ctx)
        const asPerson = (await person.tickets?.personOf(input.ticket)) ?? null
        if (asPerson === null || asPerson.user === null) return { status: 'gone' }
        const entry = functionsOf(asPerson.user).find((offered) => offered.tool === input.tool)
        if (entry === undefined) return { status: 'unknown-tool' }
        const invoke = resolveInvoker(person.callerAs?.(asPerson), entry.path)
        if (invoke === null) return { status: 'failed' }
        try {
          return {
            status: 'ok',
            result: await invoke(withoutBlanks(input.input, entry.inputSchema)),
          }
        } catch (error) {
          return endedWith(error)
        }
      }),
  })
}
