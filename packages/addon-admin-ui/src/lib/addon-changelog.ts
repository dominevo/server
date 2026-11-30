/**
 * Read a package CHANGELOG.md as a list of versions, and tell which ones are
 * newer than the installed one. Pure: no React.
 *
 * An entry starts at a `## <version>` heading (`## 1.2.3`, `## [1.2.3] - date`,
 * `## v1.2.3`). Anything before the first one is the preamble.
 */

export interface ChangelogEntry {
  /** The version the heading names. */
  readonly version: string
  /** The heading line and everything under it, as markdown. */
  readonly markdown: string
}

export interface ParsedChangelog {
  readonly preamble: string
  readonly entries: readonly ChangelogEntry[]
}

const ENTRY_HEADING = /^##\s+\[?v?(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)\]?/

export function parseChangelog(markdown: string): ParsedChangelog {
  const preamble: string[] = []
  const entries: { version: string; lines: string[] }[] = []
  for (const line of markdown.split('\n')) {
    const heading = ENTRY_HEADING.exec(line)
    if (heading?.[1] !== undefined) {
      entries.push({ version: heading[1], lines: [line] })
      continue
    }
    const current = entries[entries.length - 1]
    if (current !== undefined) current.lines.push(line)
    else preamble.push(line)
  }
  return {
    preamble: preamble.join('\n').trim(),
    entries: entries.map((e) => ({ version: e.version, markdown: e.lines.join('\n').trim() })),
  }
}

interface ParsedVersion {
  readonly core: readonly [number, number, number]
  readonly prerelease: string | null
}

function parseVersion(version: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(version)
  if (match === null) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ?? null,
  }
}

/** Negative when `a` is older than `b`, positive when newer, 0 when equal or not comparable. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) return 0
  for (let i = 0; i < 3; i += 1) {
    const diff = left.core[i]! - right.core[i]!
    if (diff !== 0) return diff
  }
  if (left.prerelease === right.prerelease) return 0
  // A release is newer than its own prerelease.
  if (left.prerelease === null) return 1
  if (right.prerelease === null) return -1
  return left.prerelease.localeCompare(right.prerelease)
}

/** The entries strictly newer than `installed`, newest first as the file lists them. */
export function entriesNewerThan(
  entries: readonly ChangelogEntry[],
  installed: string,
): readonly ChangelogEntry[] {
  return entries.filter((entry) => compareVersions(entry.version, installed) > 0)
}
