#!/usr/bin/env node
// The decision half of a smart promote (D1166), kept pure so it is tested
// offline. `promote-staging.sh` gathers the facts (the files each side
// touched, the nx-affected project set of each) and asks this module whether a
// staged commit may be rebased onto a main that moved since it was tested.
//
// ALLOW only when ALL hold:
//   - no file on either side is a root / global input (see `globalReason`);
//   - the two affected project sets are DISJOINT.
// A rebase that conflicts is refused by the caller, after this says yes.
//
// Usage: node promote-decision.mjs --main-files <file> --staged-files <file>
//          --main-projects <csv> --staged-projects <csv>
// Prints `ALLOW: ...` or `REFUSE: <reason>` then the evidence lines; exit 0 / 1.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const GLOBAL_BASENAME = /^(package\.json|package-lock\.json|nx\.json|tsconfig[^/]*)$/
const GLOBAL_PREFIXES = [
  '.github/',
  'scripts/ci/',
  'packages/types/src/generated/',
  'docs/reference/',
]
const SCOPED_ROOTS = ['packages/', 'server/', 'docs/']

/** Why a path is a root/global input (or generated), or '' when it is scoped to a project. */
export function globalReason(file) {
  const base = file.slice(file.lastIndexOf('/') + 1)
  if (GLOBAL_BASENAME.test(base)) return `${file} is a root/build input (${base})`
  for (const p of GLOBAL_PREFIXES) if (file.startsWith(p)) return `${file} is under ${p}`
  if (base.endsWith('.cap.ts')) return `${file} is a capability declaration`
  if (file.split('/').includes('generated')) return `${file} is generated`
  if (/method-access-map|method-descriptions/.test(base)) return `${file} is generated`
  if (!SCOPED_ROOTS.some((r) => file.startsWith(r))) {
    return `${file} is outside packages/, server/ and docs/ (no project owns it)`
  }
  return ''
}

/**
 * @param {{mainFiles: string[], stagedFiles: string[], mainProjects: string[], stagedProjects: string[]}} facts
 * @returns {{allow: boolean, reason: string}}
 */
export function decide({ mainFiles, stagedFiles, mainProjects, stagedProjects }) {
  for (const [side, files] of [
    ['main', mainFiles],
    ['staged', stagedFiles],
  ]) {
    for (const f of files) {
      const why = globalReason(f)
      if (why) return { allow: false, reason: `${side} side touches a global input: ${why}` }
    }
  }
  // A side with project files but no project is an affected command that said
  // nothing, not proof of independence (docs-only sides legitimately own none).
  for (const [side, files, projects] of [
    ['main', mainFiles, mainProjects],
    ['staged', stagedFiles, stagedProjects],
  ]) {
    if (projects.length === 0 && files.some((f) => !f.startsWith('docs/'))) {
      return { allow: false, reason: `${side} side changed files but no affected project was reported` }
    }
  }
  const staged = new Set(stagedProjects)
  const shared = mainProjects.filter((p) => staged.has(p))
  if (shared.length > 0) {
    return { allow: false, reason: `affected projects overlap: ${shared.join(', ')}` }
  }
  return { allow: true, reason: 'disjoint affected projects, no global input on either side' }
}

const lines = (p) => (p ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean) : [])
const csv = (s) => (s ?? '').split(',').filter(Boolean)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = new Map()
  for (let i = 2; i < process.argv.length; i += 2) a.set(process.argv[i], process.argv[i + 1])
  const facts = {
    mainFiles: lines(a.get('--main-files')),
    stagedFiles: lines(a.get('--staged-files')),
    mainProjects: csv(a.get('--main-projects')),
    stagedProjects: csv(a.get('--staged-projects')),
  }
  const r = decide(facts)
  console.log(`${r.allow ? 'ALLOW' : 'REFUSE'}: ${r.reason}`)
  console.log(`  main projects:   ${facts.mainProjects.join(', ') || '(none)'}`)
  console.log(`  staged projects: ${facts.stagedProjects.join(', ') || '(none)'}`)
  console.log(`  main files (${facts.mainFiles.length}): ${facts.mainFiles.join(' ')}`)
  console.log(`  staged files (${facts.stagedFiles.length}): ${facts.stagedFiles.join(' ')}`)
  process.exit(r.allow ? 0 : 1)
}
