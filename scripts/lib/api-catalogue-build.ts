/**
 * Builds the machine-readable API catalogue (`ApiCatalogue`, the shape
 * `@dominevo/develop` parses) from the capability definitions the generator
 * already walks. Pure: no file access, so a spec can feed it a tiny cap.
 *
 * Two details: `full` carries input AND output JSON Schema (what the docs
 * site serves), `inputs` leaves the output schemas out (what the public CLI
 * bundles — the output schemas are ~80% of the bytes).
 */
import { z } from 'zod'

export type CatalogueDetail = 'full' | 'inputs'

export interface CatalogueMethodSource {
  readonly name: string
  readonly kind: string
  readonly auth: string
  readonly input: z.ZodType | undefined
  readonly output: z.ZodType | undefined
  readonly injected: boolean
}

export interface CatalogueCapSource {
  readonly capName: string
  readonly camelName: string
  readonly scope: string
  readonly mode: string
  readonly kind: string | undefined
  readonly providerKind: string | undefined
  readonly deviceTypes: readonly string[]
  readonly internal: boolean
  readonly methods: readonly CatalogueMethodSource[]
}

type JsonObject = { [key: string]: unknown }

function toJsonSchema(
  schema: z.ZodType | undefined,
  io: 'input' | 'output',
  where: string,
): JsonObject | null {
  if (schema === undefined) return null
  let json: JsonObject
  try {
    json = { ...z.toJSONSchema(schema, { unrepresentable: 'any', io }) }
  } catch (err) {
    throw new Error(`${where}: cannot render the ${io} schema`, { cause: err })
  }
  delete json['$schema']
  return json
}

export interface BuiltCatalogue {
  readonly catalogueVersion: 1
  readonly detail: CatalogueDetail
  readonly capabilities: readonly JsonObject[]
  readonly methods: readonly JsonObject[]
}

export function buildCatalogue(
  caps: readonly CatalogueCapSource[],
  descriptions: Readonly<Record<string, string>>,
  detail: CatalogueDetail,
): BuiltCatalogue {
  const capabilities: JsonObject[] = []
  const methods: JsonObject[] = []
  for (const cap of caps) {
    capabilities.push({
      name: cap.capName,
      router: cap.camelName,
      scope: cap.scope,
      mode: cap.mode,
      ...(cap.kind === undefined ? {} : { kind: cap.kind }),
      ...(cap.providerKind === undefined ? {} : { providerKind: cap.providerKind }),
      ...(cap.deviceTypes.length === 0 ? {} : { deviceTypes: [...cap.deviceTypes] }),
      internal: cap.internal,
      methodCount: cap.methods.length,
    })
    for (const m of cap.methods) {
      const methodPath = `${cap.camelName}.${m.name}`
      methods.push({
        path: methodPath,
        kind: m.kind,
        auth: m.auth,
        capability: cap.capName,
        description: descriptions[methodPath] ?? null,
        input: toJsonSchema(m.input, 'input', methodPath),
        ...(detail === 'full' ? { output: toJsonSchema(m.output, 'output', methodPath) } : {}),
      })
    }
  }
  return { catalogueVersion: 1, detail, capabilities, methods }
}

/** One method per line, so a cap change is a small diff and not one 1 MB line. */
export function serialiseCatalogue(catalogue: BuiltCatalogue): string {
  const lines = (items: readonly JsonObject[]): string =>
    items.map((item) => `  ${JSON.stringify(item)}`).join(',\n')
  return [
    '{',
    `"catalogueVersion":${String(catalogue.catalogueVersion)},`,
    `"detail":${JSON.stringify(catalogue.detail)},`,
    '"capabilities":[',
    lines(catalogue.capabilities),
    '],',
    '"methods":[',
    lines(catalogue.methods),
    ']',
    '}',
    '',
  ].join('\n')
}
