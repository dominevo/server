/**
 * What `npm run ship` may resolve by itself when its rebase on origin/main
 * conflicts (planning#1143). A conflict in a GENERATED file is not a decision:
 * the generator rewrites it from the merged sources afterwards. A conflict in
 * a CHANGELOG `[Unreleased]` block is a union of two lists of bullets.
 * Anything else is a person's to resolve.
 *
 * Pure functions on paths and text; ship-staging.mjs does the git.
 */

const GENERATED = [
  /^packages\/types\/src\/generated\//,
  /^docs\/reference\//,
  /^packages\/cli\/src\/api-catalogue\/[^/]+\.snapshot\.json$/,
]
const CHANGELOG = /(^|\/)CHANGELOG\.md$/

/** 'generated' | 'changelog' | 'manual' */
export function classifyConflictFile(file) {
  if (GENERATED.some((re) => re.test(file))) return 'generated'
  if (CHANGELOG.test(file)) return 'changelog'
  return 'manual'
}

/** Splits a list of unmerged paths by who may resolve them. */
export function classifyConflicts(files) {
  const out = { generated: [], changelog: [], manual: [] }
  for (const file of files) out[classifyConflictFile(file)].push(file)
  return out
}

/** Bullets per `### Section` (the lines before any section keyed ''), in first-seen order. */
function sectionsOf(lines) {
  const map = new Map()
  let current = ''
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    if (/^###\s/.test(line)) {
      current = line
      if (!map.has(current)) map.set(current, [])
    } else if (line.trim() !== '') {
      if (!map.has(current)) map.set(current, [])
      map.get(current).push(line)
    }
  }
  return map
}

/** Union of two sides' lines: sections by heading, bullets de-duplicated, ours first. */
export function unionChangelogSides(ours, theirs) {
  const merged = sectionsOf(ours)
  for (const [heading, bullets] of sectionsOf(theirs)) {
    const into = merged.get(heading) ?? []
    for (const bullet of bullets) if (!into.includes(bullet)) into.push(bullet)
    merged.set(heading, into)
  }
  const out = []
  for (const [heading, bullets] of merged) {
    if (heading !== '') out.push(heading)
    out.push(...bullets, '')
  }
  return out
}

/**
 * Resolves every conflict hunk of a CHANGELOG.md as a union. Returns the
 * merged text, or null when a hunk lies outside `## [Unreleased]` (two edits
 * of a released section are a person's to read) or the markers are malformed.
 * "Ours" is the side being rebased onto (upstream), "theirs" the replayed commit.
 */
export function mergeChangelogConflict(text) {
  const lines = text.split('\n')
  const out = []
  let heading = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^## /.test(line)) heading = line
    if (!line.startsWith('<<<<<<< ')) {
      out.push(line)
      continue
    }
    if (!heading.startsWith('## [Unreleased]')) return null
    const ours = []
    const theirs = []
    let side = ours
    let closed = false
    for (i += 1; i < lines.length; i++) {
      const inner = lines[i]
      if (inner.startsWith('||||||| ')) side = []
      else if (inner === '=======') side = theirs
      else if (inner.startsWith('>>>>>>> ')) {
        closed = true
        break
      } else side.push(inner)
    }
    if (!closed) return null
    out.push(...unionChangelogSides(ours, theirs))
  }
  return out.join('\n')
}
