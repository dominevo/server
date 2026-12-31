/**
 * The hub's tools, registered from the hub's own catalog (planning#1392).
 *
 * The hub lists the tools THIS credential may use (`mcp.listTools`); each is
 * registered here with the description and input schema the hub gave and
 * forwarded to its method by the generic dispatcher in `@dominevo/develop`. No
 * tool of a method that declares `mcp:` is written by hand in this package.
 *
 * With no session, or a hub that does not serve the catalog, nothing from the
 * hub is registered and the reason is stated (the `hub_tools` tool, and one line
 * on stderr at start) — never an empty list that reads as "nothing to do".
 */
import { McpServer, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  loadMcpCatalog,
  confirmationCaller,
  runCatalogTool,
  type CatalogCallResult,
  type NoSessionOutcome,
} from '@dominevo/develop'
import type { McpToolEntry } from '@dominevo/types'
import type { McpContext, ToolTextResult } from './context.js'
import { noSessionResult } from './ops-hub.js'
import { text } from './tool-result.js'
import type { Toolset } from './toolsets.js'

export const HUB_TOOLS_TOOL = 'hub_tools'

/** The toolsets whose tools the hub's catalog can contribute to. */
const HUB_TOOLSETS: readonly Toolset[] = ['ops', 'configure', 'support']

const EMPTY: CatalogStatus = { status: 'loaded', tools: [], skipped: [] }

export interface SkippedHubTool {
  readonly tool: string
  readonly reason: string
}

export type CatalogStatus =
  | {
      readonly status: 'loaded'
      readonly tools: readonly string[]
      readonly skipped: readonly SkippedHubTool[]
    }
  | {
      readonly status: 'local-only'
      readonly reason: 'no-session' | 'no-catalog' | 'unauthorized' | 'unreachable'
      readonly message: string
    }

export interface CatalogRegistration {
  /** Ask the hub again and make the registered hub tools match. Never throws. */
  refresh(): Promise<CatalogStatus>
}

/** The one stderr line at start: what the hub contributed, or why only the local tools are there. */
export function hubToolsLine(status: CatalogStatus): string {
  return status.status === 'loaded'
    ? `dominevo mcp: ${status.tools.length} hub tool(s) from the hub's catalog`
    : `dominevo mcp: local tools only (${status.reason}) — ${status.message}`
}

function noSessionStatus(outcome: NoSessionOutcome): CatalogStatus {
  return {
    status: 'local-only',
    reason: 'no-session',
    message: `${outcome.message} — ${outcome.action}; until then only the local tools are available`,
  }
}

/** A tool's arguments as the hub's schema describes them, plus the gate's token on a write. */
function inputSchemaOf(tool: McpToolEntry): z.ZodObject {
  let base: z.ZodObject = z.looseObject({})
  if (tool.inputSchema !== null) {
    try {
      const converted = z.fromJSONSchema(tool.inputSchema)
      if (converted instanceof z.ZodObject) base = converted
    } catch {
      // A schema this client cannot read is offered as free-form: the hub validates the call.
    }
  }
  return tool.effect === 'write' ? base.extend({ confirm_token: z.string().optional() }) : base
}

function describeTool(tool: McpToolEntry): string {
  const what = tool.description ?? `Calls ${tool.path} on the hub.`
  return tool.effect === 'write'
    ? `${what} Two steps: call without confirm_token for a preview and a one-shot token, then call again with the SAME arguments and that token to apply.`
    : what
}

function resultText(result: CatalogCallResult): ToolTextResult {
  return text(result.status === 'ok' ? result.result : result)
}

/** Split the gate's token from the tool's own arguments. */
function splitToken(args: Record<string, unknown>): {
  readonly input: Record<string, unknown>
  readonly confirmToken: string | undefined
} {
  const { confirm_token: token, ...input } = args
  return { input, confirmToken: typeof token === 'string' ? token : undefined }
}

export function registerCatalogTools(
  server: McpServer,
  ctx: McpContext,
  toolsets: readonly Toolset[],
): CatalogRegistration {
  const registered = new Map<string, RegisteredTool>()

  const dispatch = async (
    tool: McpToolEntry,
    args: Record<string, unknown>,
  ): Promise<ToolTextResult> => {
    const outcome = await ctx.hub()
    if (!outcome.ok) return text(noSessionResult(outcome))
    const { input, confirmToken } = splitToken(args)
    return resultText(
      await runCatalogTool(
        ctx.gate,
        outcome.connection.client,
        tool,
        input,
        confirmToken,
        confirmationCaller(outcome.connection),
      ),
    )
  }

  const refresh = async (): Promise<CatalogStatus> => {
    const outcome = await ctx.hub()
    const load = outcome.ok ? await loadMcpCatalog(outcome.connection.client) : null
    for (const handle of registered.values()) handle.remove()
    registered.clear()
    if (!outcome.ok) return noSessionStatus(outcome)
    if (load === null || !load.ok) {
      return {
        status: 'local-only',
        reason: load?.reason ?? 'unreachable',
        message: load?.message ?? '',
      }
    }
    const skipped: SkippedHubTool[] = []
    for (const tool of load.tools) {
      if (!toolsets.includes(tool.toolset)) continue
      try {
        registered.set(
          tool.tool,
          server.registerTool(
            tool.tool,
            {
              description: describeTool(tool),
              inputSchema: inputSchemaOf(tool),
              annotations: { readOnlyHint: tool.effect === 'read' },
            },
            async (args): Promise<ToolTextResult> => dispatch(tool, args),
          ),
        )
      } catch {
        skipped.push({ tool: tool.tool, reason: 'a local tool has this name' })
      }
    }
    return { status: 'loaded', tools: [...registered.keys()].toSorted(), skipped }
  }

  // `setup` and `develop` hold no hub tool: nothing to explain, nothing to ask.
  if (!toolsets.some((t) => HUB_TOOLSETS.includes(t))) return { refresh: async () => EMPTY }

  server.registerTool(
    HUB_TOOLS_TOOL,
    {
      description:
        'The tools this hub offers this login, asked of the hub now (the hub decides which exist and which this credential may use). If the hub cannot list them — no session, or a hub too old to serve a tool catalog — says why and only the local tools remain.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async (): Promise<ToolTextResult> => text(await refresh()),
  )

  return { refresh }
}
