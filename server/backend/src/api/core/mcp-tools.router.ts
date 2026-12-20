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
import type { JsonSchemaDocument, McpToolListOutput } from '@dominevo/types'
import { protectedProcedure, procedureTierOf, trpcRouter } from '../trpc/trpc.middleware.js'
import { buildApiCatalog, inputSchemaOf, procedureShapeOf } from './api-catalog.js'
import { callableBy, type ProcedureSource } from './api-catalog.router.js'

/** A `read` tool is a query, a `write` tool a mutation; anything else is never offered. */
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

export function createMcpToolsRouter(
  getProcedures: ProcedureSource,
  tools: Readonly<Record<string, McpToolDecl>> = METHOD_MCP_TOOLS,
) {
  return trpcRouter({
    listTools: protectedProcedure.query(({ ctx }): McpToolListOutput => {
      const procedures = getProcedures()
      const out: McpToolEntry[] = []
      const catalog = buildApiCatalog(procedures, procedureTierOf)
      const byPath = new Map(catalog.map((entry) => [entry.path, entry]))
      for (const entry of catalog) {
        const decl = tools[entry.path]
        if (decl === undefined || !effectMatchesKind(decl, entry.kind)) continue
        if (callableBy(ctx.user, entry) === 'no') continue
        const omit = decl.omit ?? []
        // A write tool's dry run reads its preview as the same caller: one it cannot read is no tool.
        const preview =
          decl.preview === undefined ? null : siblingPath(entry.path, decl.preview.method)
        if (preview !== null) {
          const previewEntry = byPath.get(preview)
          if (previewEntry === undefined || previewEntry.kind !== 'query') continue
          if (callableBy(ctx.user, previewEntry) === 'no') continue
        }
        const shape = procedureShapeOf(procedures[entry.path])
        const schema = shape === null ? null : inputSchemaOf(shape).schema
        out.push({
          tool: decl.tool,
          path: entry.path,
          description: entry.description,
          effect: decl.effect,
          toolset: decl.toolset,
          inputSchema: schema === null ? null : withoutFields(schema, omit),
          preview,
          omit: [...omit],
        })
      }
      return { tools: out.toSorted((a, b) => a.tool.localeCompare(b.tool)) }
    }),
  })
}
