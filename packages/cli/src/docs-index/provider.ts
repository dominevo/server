/**
 * Which docs index this process answers from (D1077 pattern).
 *
 * A live read from the docs site wins whenever it parses: the docs are the
 * source and carry the section text. The snapshot bundled in this CLI is the
 * fallback and holds titles, descriptions and headings only, so a search still
 * finds the page offline and `docs_read` says the body needs the live index.
 * Every answer says which one it used, and why the bundled one answered.
 */
import type { FetchFn } from '../mcp/context.js'
import { DocsIndexSchema, type DocsIndex } from './schema.js'
import snapshot from './docs-index.snapshot.json' with { type: 'json' }

export const DOCS_INDEX_URL = 'https://dominevo.app/docs-index/v1/index.json'
export const DOCS_LIVE_TIMEOUT_MS = 8_000
export const DOCS_LIVE_TTL_MS = 60 * 60_000
/** How long a failed live read is remembered, so a dead network costs one timeout, not one per call. */
export const DOCS_LIVE_FAILURE_TTL_MS = 5 * 60_000
/** The bundled snapshot must stay below this; above it the body does not ship. */
export const DOCS_SNAPSHOT_MAX_BYTES = 1_500_000

export type DocsSource = 'live' | 'bundled'

export interface ResolvedDocsIndex {
  readonly index: DocsIndex
  readonly source: DocsSource
  /** Why the bundled copy answered, when a live read was attempted or turned off. */
  readonly note: string | null
}

export type DocsIndexProvider = () => Promise<ResolvedDocsIndex>

export interface DocsIndexResolverOptions {
  readonly fetch: FetchFn
  /** `false` (`--no-docs-fetch`): never leave the machine. */
  readonly live: boolean
  readonly now?: () => number
  readonly url?: string
  readonly timeoutMs?: number
  readonly bundled?: DocsIndex
}

let bundledCache: DocsIndex | null = null

/** The snapshot shipped inside this CLI. One that does not parse is a build defect, and throws. */
export function bundledDocsIndex(): DocsIndex {
  bundledCache ??= DocsIndexSchema.parse(snapshot)
  return bundledCache
}

export const bundledDocsOnly: DocsIndexProvider = async () => ({
  index: bundledDocsIndex(),
  source: 'bundled',
  note: null,
})

interface LiveAttempt {
  readonly atMs: number
  readonly index: DocsIndex | null
  readonly failure: string | null
}

async function readLive(options: DocsIndexResolverOptions): Promise<DocsIndex | string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DOCS_LIVE_TIMEOUT_MS)
  try {
    const response = await options.fetch(options.url ?? DOCS_INDEX_URL, {
      signal: controller.signal,
    })
    if (!response.ok) return `the docs site answered ${String(response.status)}`
    const parsed = DocsIndexSchema.safeParse(await response.json())
    if (!parsed.success) return 'the docs site answered a document this CLI cannot read'
    return parsed.data
  } catch (err) {
    return controller.signal.aborted
      ? 'the docs site did not answer in time'
      : `the docs site could not be reached (${err instanceof Error ? err.name : 'error'})`
  } finally {
    clearTimeout(timer)
  }
}

/** A provider that reads the docs site at most once per TTL and falls back to the snapshot. */
export function createDocsIndexProvider(options: DocsIndexResolverOptions): DocsIndexProvider {
  const bundled = (): DocsIndex => options.bundled ?? bundledDocsIndex()
  if (!options.live) {
    return async () => ({
      index: bundled(),
      source: 'bundled',
      note: 'live docs read is turned off (--no-docs-fetch)',
    })
  }
  const now = options.now ?? Date.now
  let last: LiveAttempt | null = null
  return async () => {
    const ttl = last?.index ? DOCS_LIVE_TTL_MS : DOCS_LIVE_FAILURE_TTL_MS
    if (last === null || now() - last.atMs >= ttl) {
      const live = await readLive(options)
      last =
        typeof live === 'string'
          ? { atMs: now(), index: null, failure: live }
          : { atMs: now(), index: live, failure: null }
    }
    if (last.index === null) return { index: bundled(), source: 'bundled', note: last.failure }
    return { index: last.index, source: 'live', note: null }
  }
}
