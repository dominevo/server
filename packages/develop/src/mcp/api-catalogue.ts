/**
 * The machine-readable API catalogue the generator writes next to `api.md`
 * (`scripts/gen-api-reference.ts`): every tRPC method with its tier, kind,
 * owning capability, description and JSON Schema. The developer MCP reads
 * `api.md`; the public MCP reads this (a bundled snapshot, or the full one the
 * docs site serves). Both build the same {@link ApiIndex} from it, so the one
 * gate that refuses a hallucinated path is shared.
 *
 * `detail: 'inputs'` leaves the output schemas out (size); `'full'` has them.
 */
import { z } from 'zod'
import type { ApiIndex, ApiMethod } from './api-index.js'

const JsonSchemaDocSchema = z.record(z.string(), z.unknown())

export const ApiCatalogueMethodSchema = z.object({
  path: z.string().min(1),
  kind: z.enum(['query', 'mutation', 'subscription']),
  auth: z.enum(['public', 'protected', 'admin']),
  capability: z.string().min(1),
  description: z.string().nullable(),
  input: JsonSchemaDocSchema.nullable(),
  output: JsonSchemaDocSchema.nullable().optional(),
})
export type ApiCatalogueMethod = z.infer<typeof ApiCatalogueMethodSchema>

export const ApiCatalogueCapabilitySchema = z.object({
  name: z.string().min(1),
  router: z.string().min(1),
  scope: z.string(),
  mode: z.string(),
  kind: z.string().optional(),
  providerKind: z.string().optional(),
  deviceTypes: z.array(z.string()).optional(),
  internal: z.boolean(),
  methodCount: z.number().int().nonnegative(),
})
export type ApiCatalogueCapability = z.infer<typeof ApiCatalogueCapabilitySchema>

export const ApiCatalogueSchema = z.object({
  catalogueVersion: z.literal(1),
  detail: z.enum(['full', 'inputs']),
  /** The `@dominevo/server` version it describes; stamped by the docs site, absent in the repo copy. */
  serverVersion: z.string().optional(),
  capabilities: z.array(ApiCatalogueCapabilitySchema),
  methods: z.array(ApiCatalogueMethodSchema),
})
export type ApiCatalogue = z.infer<typeof ApiCatalogueSchema>

/** Throws on a document that is not a catalogue. */
export function parseApiCatalogue(raw: unknown): ApiCatalogue {
  return ApiCatalogueSchema.parse(raw)
}

/** The index the query/call gates read. A catalogue method IS an `ApiMethod`. */
export function catalogueIndex(catalogue: ApiCatalogue): ApiIndex {
  const out = new Map<string, ApiMethod>()
  for (const m of catalogue.methods) {
    if (out.has(m.path)) continue
    out.set(m.path, {
      path: m.path,
      kind: m.kind,
      auth: m.auth,
      capability: m.capability,
    })
  }
  return out
}

export interface CatalogueHit {
  readonly path: string
  readonly kind: ApiCatalogueMethod['kind']
  readonly auth: ApiCatalogueMethod['auth']
  readonly capability: string
  readonly description: string | null
  readonly score: number
}

const WORD = /[a-z0-9]+/g

function words(text: string): string[] {
  // camelCase splits into words so "listRules" answers "list rules".
  return (
    text
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .match(WORD) ?? []
  ).filter((w) => w.length > 0)
}

/** Free-text search over path, capability and description. Best first; ties by path. */
export function searchCatalogue(
  catalogue: ApiCatalogue,
  query: string,
  limit: number,
): readonly CatalogueHit[] {
  const terms = [...new Set(words(query))]
  if (terms.length === 0) return []
  const hits: CatalogueHit[] = []
  for (const m of catalogue.methods) {
    const pathWords = new Set(words(m.path))
    const capWords = new Set(words(m.capability))
    const descWords = new Set(words(m.description ?? ''))
    let score = 0
    for (const t of terms) {
      if (pathWords.has(t)) score += 4
      else if (m.path.toLowerCase().includes(t)) score += 2
      if (capWords.has(t)) score += 3
      if (descWords.has(t)) score += 1
    }
    if (score > 0) {
      hits.push({
        path: m.path,
        kind: m.kind,
        auth: m.auth,
        capability: m.capability,
        description: m.description,
        score,
      })
    }
  }
  return hits
    .toSorted((a, b) => b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, limit)
}

export function describeMethod(catalogue: ApiCatalogue, path: string): ApiCatalogueMethod | null {
  return catalogue.methods.find((m) => m.path === path) ?? null
}

export interface CapabilityDescription {
  readonly capability: ApiCatalogueCapability
  readonly methods: readonly ApiCatalogueMethod[]
}

export function describeCapability(
  catalogue: ApiCatalogue,
  name: string,
): CapabilityDescription | null {
  const capability = catalogue.capabilities.find((c) => c.name === name)
  if (!capability) return null
  return { capability, methods: catalogue.methods.filter((m) => m.capability === name) }
}

/** Paths of the methods with an empty or missing description, in catalogue order. */
export function catalogueDescriptionGaps(catalogue: ApiCatalogue): readonly string[] {
  return catalogue.methods
    .filter((m) => m.description === null || m.description.trim() === '')
    .map((m) => m.path)
}
