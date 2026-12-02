/**
 * Per-field degradation of the GraphQL reads (planning#872). `node-unraid` ships fixed query
 * documents; a host on an older or newer unraid-api schema refuses the whole query for one
 * field it lacks (`Cannot query field "nominalPower" on type "UPSPower"`).
 *
 * Mechanism: a `fetch` wrapper under the GraphQL client. When a response carries those
 * validation errors it removes exactly the named fields from the query text and retries; the
 * removed set is remembered per operation, so every later poll sends the reduced query in ONE
 * request. A field read as absent is unknown (null) downstream, never 0 (D393).
 *
 * Why the validation error and not introspection: the error names the exact field the server
 * refused, costs nothing on a host that has the whole schema, and needs no second request
 * shape or permission; introspection can be disabled on a hardened server.
 */

/** The error a GraphQL server answers when a selected field is not in its schema. */
const MISSING_FIELD = /Cannot query field "([^"]+)" on type "([^"]+)"/

/** Upper bound of retries for one request: one per missing field, never a loop. */
const MAX_DEGRADE_ROUNDS = 8

/** Fields the host's schema lacks, per GraphQL operation name, in discovery order. */
export class UnraidSchemaGaps {
  readonly #byOperation = new Map<string, Set<string>>()

  /** Record a missing field; true when it was not known yet. */
  add(operation: string, field: string): boolean {
    const set = this.#byOperation.get(operation) ?? new Set<string>()
    const isNew = !set.has(field)
    set.add(field)
    this.#byOperation.set(operation, set)
    return isNew
  }

  fieldsOf(operation: string): readonly string[] {
    return [...(this.#byOperation.get(operation) ?? [])]
  }

  operations(): readonly string[] {
    return [...this.#byOperation.keys()]
  }
}

/** Index of the `}` closing the `{` at `open`, or -1. */
function closingBrace(text: string, open: number): number {
  let depth = 0
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** Remove every selection of `field` (with its arguments and sub-selection) from a query. */
export function stripFieldFromQuery(query: string, field: string): string {
  const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const head = new RegExp(`(^|[\\s{,])${escaped}(?=[\\s{(},]|$)`, 'g')
  let out = query
  for (let guard = 0; guard < 64; guard += 1) {
    head.lastIndex = 0
    const match = head.exec(out)
    if (match === null) return out
    const start = match.index + (match[1]?.length ?? 0)
    let end = start + field.length
    const afterName = /^\s*/.exec(out.slice(end))?.[0].length ?? 0
    let cursor = end + afterName
    if (out[cursor] === '(') {
      const close = out.indexOf(')', cursor)
      if (close === -1) return out
      end = close + 1
      cursor = end + (/^\s*/.exec(out.slice(end))?.[0].length ?? 0)
    }
    if (out[cursor] === '{') {
      const close = closingBrace(out, cursor)
      if (close === -1) return out
      end = close + 1
    } else if (out[end] === ',') {
      end += 1
    }
    out = `${out.slice(0, start)}${out.slice(end)}`
  }
  return out
}

interface GraphqlBody {
  readonly query: string
  readonly operationName?: string | null
  readonly variables?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseBody(body: unknown): GraphqlBody | null {
  if (typeof body !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(body)
    if (!isRecord(parsed) || typeof parsed['query'] !== 'string') return null
    const operationName = parsed['operationName']
    return {
      query: parsed['query'],
      operationName: typeof operationName === 'string' ? operationName : null,
      variables: parsed['variables'],
    }
  } catch {
    return null
  }
}

/** The operation name of a request: the body's, else the first `query|mutation Name` of the text. */
function operationOf(body: GraphqlBody): string | null {
  if (typeof body.operationName === 'string' && body.operationName.length > 0) {
    return body.operationName
  }
  return /\b(?:query|mutation|subscription)\s+([A-Za-z_]\w*)/.exec(body.query)?.[1] ?? null
}

/** Fields a validation-error response names as missing; empty for any other answer. */
async function missingFieldsOf(response: Response): Promise<readonly string[]> {
  if (response.ok) return []
  try {
    const parsed: unknown = await response.clone().json()
    const errors = isRecord(parsed) ? parsed['errors'] : undefined
    if (!Array.isArray(errors)) return []
    const fields: string[] = []
    for (const error of errors) {
      const message = isRecord(error) ? error['message'] : undefined
      const field = typeof message === 'string' ? MISSING_FIELD.exec(message)?.[1] : undefined
      if (field !== undefined) fields.push(field)
    }
    return fields
  } catch {
    return []
  }
}

function withQuery(init: RequestInit, body: GraphqlBody, query: string): RequestInit {
  return { ...init, body: JSON.stringify({ ...body, query }) }
}

/** Wrap a `fetch` so a refused field is dropped from the query and the request retried. */
export function createSchemaDegradingFetch(
  base: typeof fetch,
  gaps: UnraidSchemaGaps,
): typeof fetch {
  return async (input, init) => {
    const body = init === undefined ? null : parseBody(init.body)
    const operation = body === null ? null : operationOf(body)
    if (init === undefined || body === null || operation === null) return base(input, init)
    let query = body.query
    for (const known of gaps.fieldsOf(operation)) query = stripFieldFromQuery(query, known)
    for (let round = 0; ; round += 1) {
      const response = await base(input, withQuery(init, body, query))
      if (round >= MAX_DEGRADE_ROUNDS) return response
      const missing = (await missingFieldsOf(response)).filter((f) => gaps.add(operation, f))
      if (missing.length === 0) return response
      for (const field of missing) query = stripFieldFromQuery(query, field)
    }
  }
}
