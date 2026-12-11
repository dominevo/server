/**
 * A public GitHub repository read as a file tree: ONE listing request
 * (`git/trees?recursive=1`) gives every path with its blob sha, so browsing and
 * searching cost no further request, and a file is immutable per blob sha — it
 * is fetched once and cached under that sha. The listing itself is kept for a
 * TTL. GitHub is unauthenticated here, so a request can be refused for rate:
 * that is a typed `rate-limited` failure carrying when it lifts.
 */
import type { IrLibraryError } from '@dominevo/types'
import { z } from 'zod'

export const TREE_TTL_MS: number = 10 * 60 * 1000
export const MAX_CACHED_FILES: number = 200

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
}

/** One GET with the failure vocabulary of the cap. */
export async function getChecked(fetchFn: typeof fetch, url: string): Promise<Response> {
  let response: Response
  try {
    response = await fetchFn(url)
  } catch (err: unknown) {
    throw new IrLibraryFailure({
      reason: 'unreachable',
      message: err instanceof Error ? err.message : 'request failed',
    })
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

export class GithubTree {
  private cached: { readonly at: number; readonly files: readonly TreeFile[] } | null = null

  constructor(
    private readonly target: GithubRepo,
    private readonly io: GithubFetch,
    private readonly ttlMs: number = TREE_TTL_MS,
  ) {}

  async files(): Promise<readonly TreeFile[]> {
    const hit = this.cached
    if (hit !== null && this.io.now() - hit.at <= this.ttlMs) return hit.files
    const { repo, branch } = this.target
    const response = await getChecked(
      this.io.fetchFn,
      `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    )
    const parsed = TreeSchema.safeParse(await response.json().catch(() => null))
    if (!parsed.success) {
      throw new IrLibraryFailure({ reason: 'unreachable', message: 'Not a repository listing' })
    }
    if (parsed.data.truncated === true) this.io.onTruncated(repo)
    const files = parsed.data.tree
      .filter((e) => e.type === 'blob')
      .map((e) => ({ path: e.path, sha: e.sha }))
    this.cached = { at: this.io.now(), files }
    return files
  }

  async readText(path: string): Promise<string> {
    const { repo, branch } = this.target
    const response = await getChecked(
      this.io.fetchFn,
      `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch)}/${encodePath(path)}`,
    )
    return response.text()
  }
}
