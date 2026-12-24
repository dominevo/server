/**
 * The extra request headers of a provider, as secrets (planning#1530).
 *
 * A header value often IS the credential (a gateway token), so each value is held the way the API
 * key is: in the keychain, with only a marker in the `llm-providers` row, in the body's
 * `extraHeaders` slot next to `apiKey`. The provider store moves the headers between that slot and
 * `providerConfig.extraHeaders`, where every wire reads them.
 *
 * In memory a row WITHOUT a `value` is a header whose value the keychain did not serve. It is
 * never a header to leave out: `extraHeadersOf` refuses it. A header saved empty has `value: ''`.
 */
import { classifySecretWrite, type LlmProviderConfig, REDACTED_SECRET } from '@dominevo/types'
import { z } from 'zod'
import { type HttpHeader, HttpHeaderSchema } from './kinds/http-connection.js'
import { REDACTED_MARKER } from './secrets.js'

const HEADERS_FIELD = 'extraHeaders'

const HeaderRowsSchema = z.array(HttpHeaderSchema)
/** A row of any value shape: from a client it may be the marker, a secret view or a clear. */
const NamedRowSchema = z.object({ name: z.string().min(1), value: z.unknown().optional() })
const IncomingRowsSchema = z.array(NamedRowSchema)

/** One row of the body's `extraHeaders` slot; no `value` = the header was saved empty. */
export interface StoredHeader {
  readonly name: string
  readonly value?: string | undefined
}

export interface SplitConfig {
  /** The bag without its headers. */
  readonly config: LlmProviderConfig
  /** `undefined` = none, `null` = present but not a list of headers. */
  readonly headers: readonly HttpHeader[] | null | undefined
}

/** One row per name, the last one winning: what the header map of a request always did. */
function uniqueByName<T extends { readonly name: string }>(rows: readonly T[]): readonly T[] {
  return [...new Map(rows.map((row) => [row.name, row])).values()]
}

export function splitHeaders(bag: LlmProviderConfig): SplitConfig {
  const { [HEADERS_FIELD]: raw, ...config } = bag
  if (raw === undefined) return { config, headers: undefined }
  const parsed = HeaderRowsSchema.safeParse(raw)
  return { config, headers: parsed.success ? uniqueByName(parsed.data) : null }
}

/** What the row's slot takes: a value, nothing for an empty one, the token for "as stored". */
export function headersForRow(headers: readonly HttpHeader[]): StoredHeader[] {
  return headers.map(({ name, value }) =>
    value === '' ? { name } : { name, value: value ?? REDACTED_SECRET },
  )
}

/** The slot read back into the bag. A row still holding plain headers in its bag keeps those. */
export function withStoredHeaders(
  bag: LlmProviderConfig,
  stored: readonly StoredHeader[] | undefined,
): LlmProviderConfig {
  if (bag[HEADERS_FIELD] !== undefined || stored === undefined || stored.length === 0) return bag
  const rows: HttpHeader[] = stored.map(({ name, value }) =>
    value === REDACTED_SECRET ? { name } : { name, value: value ?? '' },
  )
  return { ...bag, [HEADERS_FIELD]: rows }
}

/** Wire-read redaction: the names, and the marker wherever a value is set. */
export function redactHeaders(bag: LlmProviderConfig): LlmProviderConfig {
  const { [HEADERS_FIELD]: raw, ...rest } = bag
  if (raw === undefined) return bag
  const rows: readonly unknown[] = Array.isArray(raw) ? raw : []
  return {
    ...rest,
    [HEADERS_FIELD]: rows.flatMap((row) => {
      const parsed = NamedRowSchema.safeParse(row)
      if (!parsed.success) return []
      const { name, value } = parsed.data
      return [{ name, value: value === '' ? '' : REDACTED_MARKER }]
    }),
  }
}

export type HeaderMerge =
  | { readonly ok: true; readonly config: LlmProviderConfig }
  | { readonly ok: false; readonly message: string }

/**
 * The headers of a draft over the stored ones, matched by NAME. A value that is absent, empty or
 * a marker keeps the stored one, `{ $secretClear: true }` empties it, any other string replaces
 * it. A header the draft does not list is gone. A draft that keeps a value nobody stored (a new
 * or renamed header with no value typed) is refused: it would be sent with the wrong value.
 */
export function mergeHeaders(
  existing: LlmProviderConfig | null,
  incoming: LlmProviderConfig,
): HeaderMerge {
  const { [HEADERS_FIELD]: raw, ...rest } = incoming
  if (raw === undefined) return { ok: true, config: rest }
  const parsed = IncomingRowsSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, message: 'every extra header needs a name' }
  const stored = new Map(
    (existing === null ? [] : (splitHeaders(existing).headers ?? [])).map((h) => [h.name, h]),
  )
  const rows: HttpHeader[] = []
  for (const { name, value } of uniqueByName(parsed.data)) {
    const intent =
      value === REDACTED_MARKER ? ({ kind: 'keep' } as const) : classifySecretWrite(value)
    if (intent.kind === 'set') rows.push({ name, value: intent.value })
    else if (intent.kind === 'clear') rows.push({ name, value: '' })
    else {
      const kept = stored.get(name) ?? (value === '' ? { name, value: '' } : null)
      if (kept === null) {
        return { ok: false, message: `the header "${name}" has no stored value: type its value` }
      }
      rows.push(kept)
    }
  }
  return { ok: true, config: { ...rest, [HEADERS_FIELD]: rows } }
}
