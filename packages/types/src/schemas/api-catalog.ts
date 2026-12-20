/**
 * The wire shapes of `apiCatalog.*` — the API explorer's data (planning#595).
 *
 * One entry per tRPC method the hub serves, capability and core routes alike,
 * read off the live router by the hub (never a hand-written list).
 */
import { z } from 'zod'

export const ApiProcedureKindSchema = z.enum(['query', 'mutation', 'subscription'])
export type ApiProcedureKind = z.infer<typeof ApiProcedureKindSchema>

/** The gate a method runs behind. */
export const ApiProcedureTierSchema = z.enum(['public', 'protected', 'admin'])
export type ApiProcedureTier = z.infer<typeof ApiProcedureTierSchema>

/** The token scope a capability route is matched against (its `METHOD_ACCESS_MAP` row). */
export const ApiCatalogScopeSchema = z.object({
  capName: z.string(),
  capScope: z.enum(['device', 'system']),
  access: z.enum(['view', 'create', 'delete']),
  role: z.string(),
})
export type ApiCatalogScope = z.infer<typeof ApiCatalogScopeSchema>

export const ApiCatalogEntrySchema = z.object({
  /** `<router>.<method>` — the tRPC path. */
  path: z.string(),
  router: z.string(),
  method: z.string(),
  kind: ApiProcedureKindSchema,
  tier: ApiProcedureTierSchema,
  source: z.enum(['capability', 'core']),
  /** `null` on a core route: it needs authentication only (plus admin where its tier says so). */
  scope: ApiCatalogScopeSchema.nullable(),
  hasInput: z.boolean(),
  /**
   * What the method does, carried by the cap itself (`METHOD_DESCRIPTIONS`).
   * `null` when the cap declares none, and on a core route.
   */
  description: z.string().nullable(),
})
export type ApiCatalogEntry = z.infer<typeof ApiCatalogEntrySchema>

/**
 * May the CALLER call a method. The list has no input, so a method reached
 * only through a device grant is `per-device`: the real call is allowed or
 * refused on the device its input names.
 */
export const ApiCallableSchema = z.enum(['yes', 'no', 'per-device'])
export type ApiCallable = z.infer<typeof ApiCallableSchema>

export const ApiCatalogMethodSchema = ApiCatalogEntrySchema.extend({
  callable: ApiCallableSchema,
})
export type ApiCatalogMethod = z.infer<typeof ApiCatalogMethodSchema>

export const ApiCatalogListOutputSchema = z.object({ methods: z.array(ApiCatalogMethodSchema) })
export type ApiCatalogListOutput = z.infer<typeof ApiCatalogListOutputSchema>

/** A JSON Schema document, as the explorer receives it. */
export const JsonSchemaDocumentSchema = z.record(z.string(), z.unknown())
export type JsonSchemaDocument = z.infer<typeof JsonSchemaDocumentSchema>

export const ApiCatalogInputSchemaOutputSchema = z.object({
  path: z.string(),
  hasInput: z.boolean(),
  /** The INPUT JSON schema (what the caller sends); `null` without input or when it could not be produced. */
  schema: JsonSchemaDocumentSchema.nullable(),
  /** Why no schema could be produced (a non-Zod parser, an unrepresentable type). */
  error: z.string().nullable(),
})
export type ApiCatalogInputSchemaOutput = z.infer<typeof ApiCatalogInputSchemaOutputSchema>

/**
 * One MCP tool the hub offers THIS caller (planning#1392). The tool is a cap
 * method that declares `mcp:` beside itself; the hub lists only the ones the
 * caller may call, so a client never shows a tool that would be refused.
 */
export const McpToolEntrySchema = z.object({
  /** The tool name (snake_case), from the cap's `mcp.tool`. */
  tool: z.string(),
  /** The tRPC path the tool forwards to. */
  path: z.string(),
  description: z.string().nullable(),
  /** `read` calls the query; `write` runs behind the client's preview and confirm gate. */
  effect: z.enum(['read', 'write']),
  toolset: z.enum(['ops', 'configure', 'support']),
  /** The input as JSON Schema; `null` for a method without input or one whose schema cannot be produced. */
  inputSchema: JsonSchemaDocumentSchema.nullable(),
  /** A `write` tool's dry-run read (a query of the same cap, same input); `null` = none. */
  preview: z.string().nullable(),
  /** Input fields the tool does not expose; already dropped from `inputSchema`. */
  omit: z.array(z.string()),
})
export type McpToolEntry = z.infer<typeof McpToolEntrySchema>

export const McpToolListOutputSchema = z.object({ tools: z.array(McpToolEntrySchema) })
export type McpToolListOutput = z.infer<typeof McpToolListOutputSchema>
