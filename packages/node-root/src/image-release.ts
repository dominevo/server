/**
 * The newest RELEASED image (planning#1678): the product version a container or the desktop app
 * would be replaced with today, read from the project's own public release list.
 *
 * npm's `@dominevo/server` version is another scale (D943) and moves without any new image, so it
 * says nothing about the image. The release list does: a release is a draft until every image and
 * installer of it is published, and the "latest" release is never a draft.
 */

/** The newest released image. */
export interface ImageRelease {
  /** The product version (`0.1.5`), the scale of `DOMINEVO_PRODUCT_VERSION`. */
  readonly version: string
  /** The `@dominevo/server` baked into it, `null` when the release does not say. */
  readonly serverVersion: string | null
}

const LATEST_RELEASE_URL = 'https://api.github.com/repos/dominevo/server/releases/latest'
const RELEASE_READ_TIMEOUT_MS = 15_000

const PRODUCT_TAG = /^v(\d+\.\d+\.\d+)$/
/** The line the release workflow writes in the notes of every release. */
const BAKED_SERVER = /@dominevo\/server@(\d+\.\d+\.\d+)/

/** The release an answer describes. Throws when it describes none: no answer is never "current". */
export function imageReleaseOf(answer: unknown): ImageRelease {
  if (typeof answer !== 'object' || answer === null)
    throw new Error('the release list is unreadable')
  const field = (name: string): unknown => Reflect.get(answer, name)
  const tag = field('tag_name')
  const version = typeof tag === 'string' ? PRODUCT_TAG.exec(tag)?.[1] : undefined
  if (version === undefined || field('draft') === true || field('prerelease') === true) {
    throw new Error(`the newest release is not a product release (${String(tag)})`)
  }
  const notes = field('body')
  const baked = typeof notes === 'string' ? BAKED_SERVER.exec(notes)?.[1] : undefined
  return { version, serverVersion: baked ?? null }
}

/** One bounded read of the newest release. Throws when it cannot be read. */
export async function readNewestImageRelease(fetchFn: typeof fetch = fetch): Promise<ImageRelease> {
  const response = await fetchFn(LATEST_RELEASE_URL, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'dominevo' },
    signal: AbortSignal.timeout(RELEASE_READ_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`the release list answered ${response.status}`)
  const answer: unknown = await response.json()
  return imageReleaseOf(answer)
}
