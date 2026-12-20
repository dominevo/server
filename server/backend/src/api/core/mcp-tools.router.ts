/**
 * `mcp.*` — the MCP tool catalog the hub serves (planning#1392).
 *
 *   listTools   the cap methods that declare `mcp:` beside themselves, each with
 *               its tool name, description, effect and input JSON Schema —
 *               ONLY the ones the CALLER may call. A client never shows a tool
 *               the hub would refuse, and a new tool is a new backend method:
 *               zero client code.
 *
 * Open to any authenticated session on purpose: the filter is `callableBy`, the
 * same gate `apiCatalog.list` marks each method with, and the real call is
 * authorized again by the method's own procedure. A `per-device` method is
 * listed (its device is named by the input, and decided there).
 */
import { METHOD_MCP_TOOLS, type McpToolDecl, type McpToolEntry } from '@dominevo/types'
import type { McpToolListOutput } from '@dominevo/types'
import { protectedProcedure, procedureTierOf, trpcRouter } from '../trpc/trpc.middleware.js'
import { buildApiCatalog, inputSchemaOf, procedureShapeOf } from './api-catalog.js'
import { callableBy, type ProcedureSource } from './api-catalog.router.js'

/** A `read` tool is a query, a `write` tool a mutation; anything else is never offered. */
function effectMatchesKind(decl: McpToolDecl, kind: string): boolean {
  return decl.effect === 'read' ? kind === 'query' : kind === 'mutation'
}

export function createMcpToolsRouter(
  getProcedures: ProcedureSource,
  tools: Readonly<Record<string, McpToolDecl>> = METHOD_MCP_TOOLS,
) {
  return trpcRouter({
    listTools: protectedProcedure.query(({ ctx }): McpToolListOutput => {
      const procedures = getProcedures()
      const out: McpToolEntry[] = []
      for (const entry of buildApiCatalog(procedures, procedureTierOf)) {
        const decl = tools[entry.path]
        if (decl === undefined || !effectMatchesKind(decl, entry.kind)) continue
        if (callableBy(ctx.user, entry) === 'no') continue
        const shape = procedureShapeOf(procedures[entry.path])
        out.push({
          tool: decl.tool,
          path: entry.path,
          description: entry.description,
          effect: decl.effect,
          toolset: decl.toolset,
          inputSchema: shape === null ? null : inputSchemaOf(shape).schema,
        })
      }
      return { tools: out.toSorted((a, b) => a.tool.localeCompare(b.tool)) }
    }),
  })
}
