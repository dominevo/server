#!/usr/bin/env tsx
/**
 * A promotion of a native app changes the stable build of that app and nothing else; a beta release
 * changes only betas (planning#909).
 *
 * ## The failure this catches
 *
 * `app-tracks.json` says which published build of each app is stable. A phone whose owner did not ask
 * for betas runs whatever it names, so an edit that moves two apps, or a stable build nobody ran as a
 * beta, reaches people with no step in between.
 *
 * ## What it checks
 *
 *  - the file is well formed, and every app it names is built into the directory it names by an addon
 *    that reads its builds with `readAppEntry` (any other addon would not list the beta);
 *  - every commit since the base (`--base <ref>`, else the merge base with `origin/main`, else the
 *    previous commit), and the working tree, made only changes that `npm run app-tracks` makes;
 *  - while an app is tracked, the publish run puts the stable builds back (`app-tracks … assemble`)
 *    between the build and the comparison with npm, and commits the file: without that step a publish
 *    would hand the new build to everybody.
 *
 * That the steps themselves leave the rest of a package and of the app list alone is
 * `scripts/__tests__/app-tracks.spec.ts`, through the hub's own `aggregateApps`.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { APP_TRACKS_FILE, type AppTracks, parseAppTracks, trackChanges } from './lib/app-tracks'

const ROOT = resolve(import.meta.dirname, '..')
const PUBLISH_WORKFLOW = '.github/workflows/publish-packages.yml'

const ScriptsSchema = z.object({ scripts: z.object({ build: z.string() }) })

/** One state of the file after another, each with the name of what made it. */
export interface TrackStep {
  readonly name: string
  readonly tracks: AppTracks
}

export function stepFindings(steps: readonly TrackStep[]): readonly string[] {
  return steps.flatMap(({ name, tracks }, index) => {
    const before = steps[index - 1]
    if (before === undefined) return []
    return trackChanges(before.tracks, tracks).flatMap((change) =>
      change.kind === 'refused' ? [`${name}: ${change.appId}: ${change.reason}`] : [],
    )
  })
}

/** The publish run, while an app is tracked: build, assemble, compare, and the file in the commit. */
export function workflowFindings(tracks: AppTracks, workflow: string): readonly string[] {
  if (Object.keys(tracks.apps).length === 0) return []
  const lines = workflow.split('\n').filter((line) => !line.trimStart().startsWith('#'))
  const at = (text: RegExp): number => lines.findIndex((line) => text.test(line))
  const [build, assemble] = [at(/nx run-many -t build/), at(/app-tracks\b.*\bassemble\b/)]
  const compare = at(/publish-output\.mjs/)
  const ordered = build !== -1 && build < assemble && assemble < compare
  const committed = /git add [^\n]*(?:\\\n[^\n]*)*app-tracks\.json/.test(lines.join('\n'))
  return [
    ...(ordered ? [] : [`${PUBLISH_WORKFLOW} does not assemble the builds after building them`]),
    ...(committed ? [] : [`${PUBLISH_WORKFLOW} does not commit ${APP_TRACKS_FILE}`]),
  ]
}

function sourcesOf(dir: string): readonly string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.includes('__tests__'))
    .map((file) => readFileSync(join(dir, file), 'utf8'))
}

export function packageFindings(root: string, tracks: AppTracks): readonly string[] {
  return Object.entries(tracks.apps).flatMap(([id, app]) => {
    const manifest = join(root, app.package, 'package.json')
    if (!existsSync(manifest)) return [`${id}: ${app.package} does not exist`]
    const { scripts } = ScriptsSchema.parse(JSON.parse(readFileSync(manifest, 'utf8')))
    const reads = sourcesOf(join(root, app.package, 'src')).some((s) => s.includes('readAppEntry('))
    return [
      ...(scripts.build.split(/\s+/).includes(app.dir)
        ? []
        : [`${id}: the build of ${app.package} does not write ${app.dir}`]),
      ...(reads ? [] : [`${id}: ${app.package} does not read its builds with readAppEntry`]),
    ]
  })
}

function git(...args: readonly string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}

function baseCommit(): string | null {
  const flag = process.argv.indexOf('--base')
  if (flag !== -1) {
    const named = git('rev-parse', '--verify', `${process.argv[flag + 1]}^{commit}`)
    if (named === null) throw new Error('--base does not name a commit')
    return named
  }
  const mergeBase = git('merge-base', 'HEAD', 'origin/main')
  return mergeBase === null || mergeBase === git('rev-parse', 'HEAD')
    ? git('rev-parse', '--verify', 'HEAD~1')
    : mergeBase
}

/** The file as each commit since the base left it, the base first and the working tree last. */
function stepsSince(base: string | null, now: AppTracks): readonly TrackStep[] {
  const commits =
    base === null
      ? []
      : (
          git(
            'log',
            '--first-parent',
            '--reverse',
            '--format=%H',
            `${base}..HEAD`,
            '--',
            APP_TRACKS_FILE,
          ) ?? ''
        )
          .split('\n')
          .filter(Boolean)
  const read = (commit: string): AppTracks => {
    const text = git('show', `${commit}:${APP_TRACKS_FILE}`)
    return text === null ? { apps: {} } : parseAppTracks(text)
  }
  const past = [...(base === null ? [] : [base]), ...commits]
  return [
    ...past.map((commit) => ({ name: commit.slice(0, 10), tracks: read(commit) })),
    { name: 'the working tree', tracks: now },
  ]
}

function main(): void {
  const tracks = parseAppTracks(readFileSync(join(ROOT, APP_TRACKS_FILE), 'utf8'))
  const findings = [
    ...packageFindings(ROOT, tracks),
    ...workflowFindings(tracks, readFileSync(join(ROOT, PUBLISH_WORKFLOW), 'utf8')),
    ...stepFindings(stepsSince(baseCommit(), tracks)),
  ]
  if (findings.length > 0) {
    console.error(`check-app-tracks: ${APP_TRACKS_FILE} is changed only by \`npm run app-tracks\`:`)
    for (const finding of findings) console.error(`  ${finding}`)
    process.exit(1)
  }
  console.log(
    `check-app-tracks: ${Object.keys(tracks.apps).length} tracked app(s), every change is one step`,
  )
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) main()
