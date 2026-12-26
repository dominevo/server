/**
 * What a caller may ask for as the version of a package: one published version, or the name of a
 * dist-tag. The value becomes part of an npm package spec, where any other form means something
 * else than a version of that package, so it is judged before anything reads it (planning#1559).
 */
const NUMBER = '(?:0|[1-9]\\d*)'
const IDENTIFIERS = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*'
const EXACT_VERSION = new RegExp(
  `^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-${IDENTIFIERS})?(?:\\+${IDENTIFIERS})?$`,
)
/** Letters first, no dot. `x`, `vx` and `v1` read as ranges. */
const DIST_TAG = /^(?!x$)(?!v[\dx])[a-z][a-z0-9-]*$/i
/** npm reads a name that ends like this as a file, a version included. */
const ARCHIVE_NAME = /\.(?:tgz|tar|tar\.gz)$/i
const MAX_LENGTH = 128

export function isRequestableVersion(version: string): boolean {
  if (version.length > MAX_LENGTH || ARCHIVE_NAME.test(version)) return false
  return EXACT_VERSION.test(version) || DIST_TAG.test(version)
}

/** The refusal of a requested version, for a person, or `null`. Absent means the latest one. */
export function requestedVersionRefusal(version: string | undefined): string | null {
  if (version === undefined || isRequestableVersion(version)) return null
  return `"${version.slice(0, 80)}" is not a version (1.2.3) or the name of a release tag (latest)`
}
