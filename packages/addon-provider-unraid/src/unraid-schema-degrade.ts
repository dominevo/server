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

/** Number of empty selection sets `{ }` in a query. */
function emptySelections(query: string): number {
  return (query.match(/\{\s*\}/g) ?? []).length
}

/**
 * Drop the fragment definitions nothing spreads any more. A server validates the whole
 * document and refuses one (`Fragment "X" is never used.`), so a field removed from the
 * query must take the fragment only it used along. Repeats: dropping one can orphan another.
 */
function dropUnusedFragments(query: string): string {
  let current = query
  for (;;) {
    let next = current
    for (const match of current.matchAll(/fragment\s+(\w+)\s+on\s+\w+\s*\{/g)) {
      const name = match[1]
      if (name === undefined) continue
      const open = match.index + match[0].length - 1
      const close = closingBrace(current, open)
      if (close === -1) continue
      const rest = `${current.slice(0, match.index)}${current.slice(close + 1)}`
      if (!new RegExp(`\\.\\.\\.\\s*${name}(?![\\w])`).test(rest)) {
        next = rest
        break
      }
    }
    if (next === current) return current
    current = next
  }
}

/**
 * Remove the one selection of `field` (with its arguments and sub-selection) from a query.
 * `null` is a refusal: the name occurs more than once (it may belong to another type) or
 * removing it would leave an empty selection, so the caller passes the error through.
 */
export function stripFieldFromQuery(query: string, field: string): string | null {
  const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const head = new RegExp(`(^|[\\s{,])${escaped}(?=[\\s{(},]|$)`, 'g')
  const matches = [...query.matchAll(head)]
  if (matches.length !== 1) return null
  const match = matches[0]
  if (match === undefined) return null
  const start = match.index + (match[1]?.length ?? 0)
  let end = start + field.length
  let cursor = end + (/^\s*/.exec(query.slice(end))?.[0].length ?? 0)
  if (query[cursor] === '(') {
    const close = query.indexOf(')', cursor)
    if (close === -1) return null
    end = close + 1
    cursor = end + (/^\s*/.exec(query.slice(end))?.[0].length ?? 0)
  }
  if (query[cursor] === '{') {
    const close = closingBrace(query, cursor)
    if (close === -1) return null
    end = close + 1
  } else if (query[end] === ',') {
    end += 1
  }
  const out = `${query.slice(0, start)}${query.slice(end)}`
  return emptySelections(out) > emptySelections(query) ? null : dropUnusedFragments(out)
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
    for (const known of gaps.fieldsOf(operation)) query = stripFieldFromQuery(query, known) ?? query
    for (let round = 0; ; round += 1) {
      const response = await base(input, withQuery(init, body, query))
      if (round >= MAX_DEGRADE_ROUNDS) return response
      let changed = false
      for (const field of await missingFieldsOf(response)) {
        const stripped = stripFieldFromQuery(query, field)
        // A refused strip leaves the error to the caller, logged as any section failure.
        if (stripped === null) continue
        gaps.add(operation, field)
        query = stripped
        changed = true
      }
      if (!changed) return response
    }
  }
}
