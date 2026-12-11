/**
 * A public GitHub repository read as a file tree: ONE listing request
 * (`git/trees?recursive=1`) gives every path with its blob sha, so browsing and
 * searching cost no further request, and a file is immutable per blob sha — it
 * is fetched once and cached under that sha. The listing is kept for a TTL;
 * a refresh that fails serves the stale listing, concurrent refreshes share one
 * request, and a failure is remembered briefly (until the rate limit lifts, or
 * a minute) so a broken host is not asked again on every call. GitHub is
 * unauthenticated here, so a request can be refused for rate: that is a typed
 * `rate-limited` failure carrying when it lifts. Every read is bounded in time
 * and in size.
 */
import type { IrLibraryError } from '@dominevo/types'
import { z } from 'zod'

export const TREE_TTL_MS: number = 10 * 60 * 1000
export const FAILURE_TTL_MS: number = 60 * 1000
export const MAX_CACHED_FILES: number = 200
export const FETCH_TIMEOUT_MS: number = 15 * 1000
/** A repository listing: Flipper-IRDB is a few megabytes of JSON. */
export const MAX_TREE_BYTES: number = 32 * 1024 * 1024
/** One code file. */
export const MAX_FILE_BYTES: number = 1024 * 1024

/** A typed failure of a library read; the service turns it into the cap's `failed` answer. */
export class IrLibraryFailure extends Error {
  readonly error: IrLibraryError

  constructor(error: IrLibraryError) {
    super(error.message)
    this.name = 'IrLibraryFailure'
    this.error = error
  }
}

export interface GithubRepo {
  readonly repo: string
  readonly branch: string
}

export interface TreeFile {
  /** Repo-relative path. */
  readonly path: string
  readonly sha: string
}

const TreeSchema = z.object({
  truncated: z.boolean().optional(),
  tree: z.array(z.object({ path: z.string(), type: z.string(), sha: z.string() })),
})

export function encodePath(path: string): string {
  return path
    .split('/')
    .filter((s) => s !== '')
    .map(encodeURIComponent)
    .join('/')
}

export interface GithubFetch {
  readonly fetchFn: typeof fetch
  readonly now: () => number
  readonly onTruncated: (repo: string) => void
  /** A refresh failed and the previous listing was served instead. */
  readonly onStale: (repo: string, error: IrLibraryError) => void
}

function failureOf(err: unknown): IrLibraryFailure {
  if (err instanceof IrLibraryFailure) return err
  const timedOut =
    err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
  return new IrLibraryFailure({
    reason: 'unreachable',
    message: timedOut
      ? 'The request timed out'
      : err instanceof Error
        ? err.message
        : 'request failed',
  })
}

/** One GET, bounded in time, with the failure vocabulary of the cap. */
export async function getChecked(fetchFn: typeof fetch, url: string): Promise<Response> {
  let response: Response
  try {
    response = await fetchFn(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  } catch (err: unknown) {
    throw failureOf(err)
  }
  if (response.status === 404) {
    throw new IrLibraryFailure({ reason: 'not-found', message: 'Not found in the library' })
  }
  const exhausted = response.headers.get('x-ratelimit-remaining') === '0'
  if (response.status === 429 || (response.status === 403 && exhausted)) {
    const reset = Number(response.headers.get('x-ratelimit-reset'))
    throw new IrLibraryFailure({
      reason: 'rate-limited',
      message: 'GitHub rate limit reached',
      retryAt: Number.isFinite(reset) && reset > 0 ? reset * 1000 : null,
    })
  }
  if (!response.ok) {
    throw new IrLibraryFailure({
      reason: 'unreachable',
      message: `GitHub answered ${response.status}`,
    })
  }
  return response
}

function tooLarge(maxBytes: number): IrLibraryFailure {
  return new IrLibraryFailure({
    reason: 'unreachable',
    message: `The answer is larger than ${maxBytes} bytes`,
  })
}

/** The body as text, stopping at `maxBytes` rather than reading what a host chooses to send. */
export async function readBounded(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge(maxBytes)
  const reader = response.body?.getReader()
  if (reader === undefined) {
    const text = await response.text()
    if (text.length > maxBytes) throw tooLarge(maxBytes)
    return text
  }
  const decoder = new TextDecoder()
  let received = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > maxBytes) {
        await reader.cancel()
        throw tooLarge(maxBytes)
      }
      text += decoder.decode(value, { stream: true })
    }
  } catch (err: unknown) {
    throw failureOf(err)
  }
  return text + decoder.decode()
}

interface CachedTree {
  readonly at: number
  readonly files: readonly TreeFile[]
}

interface RememberedFailure {
  readonly until: number
  readonly error: IrLibraryError
}

export class GithubTree {
  private cached: CachedTree | null = null
  private inflight: Promise<readonly TreeFile[]> | null = null
  private failure: RememberedFailure | null = null

  constructor(
    private readonly target: GithubRepo,
    private readonly io: GithubFetch,
    private readonly ttlMs: number = TREE_TTL_MS,
  ) {}

  async files(): Promise<readonly TreeFile[]> {
    const now = this.io.now()
    const hit = this.cached
    if (hit !== null && now - hit.at <= this.ttlMs) return hit.files
    if (this.failure !== null && now < this.failure.until) {
      if (hit !== null) return hit.files
      throw new IrLibraryFailure(this.failure.error)
    }
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = null
    })
    return this.inflight
  }

  private async refresh(): Promise<readonly TreeFile[]> {
    try {
      const files = await this.fetchListing()
      this.cached = { at: this.io.now(), files }
      this.failure = null
      return files
    } catch (err: unknown) {
      const failed = failureOf(err)
      const now = this.io.now()
      const retryAt = failed.error.reason === 'rate-limited' ? failed.error.retryAt : null
      this.failure = {
        until: retryAt !== null && retryAt > now ? retryAt : now + FAILURE_TTL_MS,
        error: failed.error,
      }
      if (this.cached === null) throw failed
      this.io.onStale(this.target.repo, failed.error)
      return this.cached.files
    }
  }

  private async fetchListing(): Promise<readonly TreeFile[]> {
    const { repo, branch } = this.target
    const response = await getChecked(
      this.io.fetchFn,
      `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    )
    let json: unknown = null
    try {
      json = JSON.parse(await readBounded(response, MAX_TREE_BYTES))
    } catch (err: unknown) {
      if (err instanceof IrLibraryFailure) throw err
    }
    const parsed = TreeSchema.safeParse(json)
    if (!parsed.success) {
      throw new IrLibraryFailure({ reason: 'unreachable', message: 'Not a repository listing' })
    }
    if (parsed.data.truncated === true) this.io.onTruncated(repo)
    return parsed.data.tree
      .filter((e) => e.type === 'blob')
      .map((e) => ({ path: e.path, sha: e.sha }))
  }

  async readText(path: string): Promise<string> {
    const { repo, branch } = this.target
    const response = await getChecked(
      this.io.fetchFn,
      `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch)}/${encodePath(path)}`,
    )
    return readBounded(response, MAX_FILE_BYTES)
  }
}
