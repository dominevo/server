/**
 * Which API catalogue this process answers from (D1077 pattern, like the docs
 * index). A live read of the FULL catalogue for the hub's own server version
 * wins whenever it parses; the snapshot bundled in this CLI is the fallback and
 * has the input schemas but not the output schemas. Every answer says which one
 * it used and why the bundled one answered.
 *
 * The docs site serves `<base>/<serverVersion>.json` (the exact version the
 * hub runs) and `<base>/latest.json`; the shape is `ApiCatalogue` with
 * `detail: 'full'` and `serverVersion` stamped.
 */
import { parseApiCatalogue, type ApiCatalogue } from '@dominevo/develop'
import type { FetchFn } from '../mcp/context.js'
import snapshot from './api-catalogue.snapshot.json' with { type: 'json' }

export const API_CATALOGUE_BASE_URL = 'https://dominevo.app/api-catalogue/v1'
export const API_CATALOGUE_TIMEOUT_MS = 15_000
export const API_CATALOGUE_TTL_MS = 60 * 60_000
export const API_CATALOGUE_FAILURE_TTL_MS = 5 * 60_000
/** The bundled snapshot (input schemas, no output schemas) must stay below this. */
export const API_CATALOGUE_SNAPSHOT_MAX_BYTES = 1_800_000

export type ApiCatalogueSource = 'live' | 'bundled'

export interface ResolvedApiCatalogue {
  readonly catalogue: ApiCatalogue
  /** The snapshot shipped in this CLI: the second opinion a query must agree with. */
  readonly snapshot: ApiCatalogue
  readonly source: ApiCatalogueSource
  /** Why the bundled copy answered, when a live read was attempted or turned off. */
  readonly note: string | null
}

/** `serverVersion`: the version the hub runs, or null when it is not known. */
export type ApiCatalogueProvider = (serverVersion: string | null) => Promise<ResolvedApiCatalogue>

export interface ApiCatalogueResolverOptions {
  readonly fetch: FetchFn
  /** `false` (`--no-docs-fetch`): never leave the machine. */
  readonly live: boolean
  readonly now?: () => number
  readonly baseUrl?: string
  readonly timeoutMs?: number
  readonly bundled?: ApiCatalogue
}

let bundledCache: ApiCatalogue | null = null

/** The snapshot shipped inside this CLI. One that does not parse is a build defect, and throws. */
export function bundledApiCatalogue(): ApiCatalogue {
  bundledCache ??= parseApiCatalogue(snapshot)
  return bundledCache
}

export const bundledCatalogueOnly: ApiCatalogueProvider = async () => ({
  catalogue: bundledApiCatalogue(),
  snapshot: bundledApiCatalogue(),
  source: 'bundled',
  note: null,
})

interface LiveAttempt {
  readonly atMs: number
  readonly catalogue: ApiCatalogue | null
  readonly failure: string | null
}

async function readLive(
  options: ApiCatalogueResolverOptions,
  key: string,
): Promise<ApiCatalogue | string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? API_CATALOGUE_TIMEOUT_MS)
  try {
    const url = `${options.baseUrl ?? API_CATALOGUE_BASE_URL}/${key}.json`
    const response = await options.fetch(url, { signal: controller.signal })
    if (!response.ok) return `the docs site answered ${String(response.status)} for ${key}`
    const parsed = parseCatalogue(await response.json())
    return parsed ?? 'the docs site answered a document this CLI cannot read'
  } catch (err) {
    return controller.signal.aborted
      ? 'the docs site did not answer in time'
      : `the docs site could not be reached (${err instanceof Error ? err.name : 'error'})`
  } finally {
    clearTimeout(timer)
  }
}

function parseCatalogue(raw: unknown): ApiCatalogue | null {
  try {
    return parseApiCatalogue(raw)
  } catch {
    return null
  }
}

/** A provider that reads the docs site at most once per TTL per version and falls back to the snapshot. */
export function createApiCatalogueProvider(
  options: ApiCatalogueResolverOptions,
): ApiCatalogueProvider {
  const bundled = (): ApiCatalogue => options.bundled ?? bundledApiCatalogue()
  if (!options.live) {
    return async () => ({
      catalogue: bundled(),
      snapshot: bundled(),
      source: 'bundled',
      note: 'live docs read is turned off (--no-docs-fetch)',
    })
  }
  const now = options.now ?? Date.now
  const attempts = new Map<string, LiveAttempt>()
  return async (serverVersion) => {
    const key = serverVersion ?? 'latest'
    const last = attempts.get(key)
    const ttl = last?.catalogue ? API_CATALOGUE_TTL_MS : API_CATALOGUE_FAILURE_TTL_MS
    let attempt = last
    if (attempt === undefined || now() - attempt.atMs >= ttl) {
      const live = await readLive(options, key)
      attempt =
        typeof live === 'string'
          ? { atMs: now(), catalogue: null, failure: live }
          : { atMs: now(), catalogue: live, failure: null }
      attempts.set(key, attempt)
    }
    if (attempt.catalogue === null) {
      return {
        catalogue: bundled(),
        snapshot: bundled(),
        source: 'bundled',
        note: attempt.failure,
      }
    }
    return {
      catalogue: attempt.catalogue,
      snapshot: bundled(),
      source: 'live',
      note: null,
    }
  }
}
