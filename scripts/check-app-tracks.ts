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
 *    previous commit), and the working tree, made only changes that `npm run app-tracks` makes. A stable build
 *    may be one the file named stable before (`restore`); an added app is compared with the package on
 *    npm, the only time this asks the network; a step a later one took back is not held against it;
 *  - while an app is tracked, the publish run runs this guard, then puts the stable builds back
 *    (`app-tracks … assemble`) between the build and the comparison with npm, and commits the file:
 *    without that step a publish would hand the new build to everybody.
 *
 * That the steps themselves leave the rest of a package and of the app list alone is
 * `scripts/__tests__/app-tracks.spec.ts`, through the hub's own `aggregateApps`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { describeBuild, type FetchPackage, readPackageJson } from './lib/app-track-packages'
import {
  APP_TRACKS_FILE,
  type AppTracks,
  parseAppTracks,
  type TrackedApp,
  trackChanges,
} from './lib/app-tracks'
import { gitOutput, type TrackStep, tracksAt, trackSteps } from './lib/app-tracks-history'
import { fetchFromNpm } from './lib/npm-package'

const ROOT = resolve(import.meta.dirname, '..')
const PUBLISH_WORKFLOW = '.github/workflows/publish-packages.yml'

const ScriptsSchema = z.object({ scripts: z.object({ build: z.string() }) })

/** Whether a later step gave the app back what it had before step `index`; the step that did, or null. */
function undoneAt(steps: readonly TrackStep[], index: number, appId: string): number | null {
  const before = steps[index - 1]?.tracks.apps[appId]
  const found = steps.findIndex(
    ({ tracks }, later) => later > index && isDeepStrictEqual(tracks.apps[appId], before),
  )
  return found === -1 ? null : found
}

/**
 * The steps no command makes, `past` being the file before the first of them. A refused step that a later
 * one took back is over: without that a mistake on main would refuse every publish after it.
 */
export function stepFindings(
  steps: readonly TrackStep[],
  past: readonly AppTracks[] = [],
): readonly string[] {
  const findings: string[] = []
  const takenBack = new Map<string, number>()
  const history = [...past]
  steps.forEach(({ name, tracks }, index) => {
    const before = steps[index - 1]
    if (before === undefined) return
    const settled = Object.entries(before.tracks.apps).filter(
      ([appId]) => index - 1 >= (takenBack.get(appId) ?? 0),
    )
    history.push({ apps: Object.fromEntries(settled) })
    for (const change of trackChanges(before.tracks, tracks, history)) {
      if (change.kind !== 'refused' || index <= (takenBack.get(change.appId) ?? 0)) continue
      const undone = undoneAt(steps, index, change.appId)
      if (undone === null) findings.push(`${name}: ${change.appId}: ${change.reason}`)
      else takenBack.set(change.appId, undone)
    }
  })
  return findings
}

/** An added app is what `track` writes: the build npm serves under the version the file names. */
export async function addedFindings(
  root: string,
  steps: readonly TrackStep[],
  fetch: FetchPackage,
): Promise<readonly string[]> {
  const findings: string[] = []
  for (const [index, { name, tracks }] of steps.entries()) {
    const before = steps[index - 1]
    if (before === undefined) continue
    for (const change of trackChanges(before.tracks, tracks)) {
      const app = tracks.apps[change.appId]
      if (change.kind !== 'added' || app === undefined || app.stable === null) continue
      if (undoneAt(steps, index, change.appId) !== null) continue
      const npmName = readPackageJson(join(root, app.package)).name
      const { published } = app.stable
      const dir = await fetch(npmName, published)
      if (dir === null || !isTheBuildOf(dir, app, published))
        findings.push(`${name}: ${change.appId}: not the build ${npmName}@${published} carries`)
    }
  }
  return findings
}

function isTheBuildOf(dir: string, app: TrackedApp, published: string): boolean {
  try {
    return isDeepStrictEqual(describeBuild(dir, app.dir, published, app.dir), app.stable)
  } catch {
    // No build in that directory, or one without a readable build.json: `track` refuses it too.
    return false
  }
}

/** The publish run, while an app is tracked: build, assemble, compare, and the file in the commit. */
export function workflowFindings(tracks: AppTracks, workflow: string): readonly string[] {
  if (Object.keys(tracks.apps).length === 0) return []
  const lines = workflow.split('\n').filter((line) => !line.trimStart().startsWith('#'))
  const at = (text: RegExp): number => lines.findIndex((line) => text.test(line))
  const [build, assemble] = [at(/nx run-many -t build/), at(/app-tracks\b.*\bassemble\b/)]
  const guard = at(/check-app-tracks\.ts/)
  const compare = at(/publish-output\.mjs/)
  const ordered = build !== -1 && build < assemble && assemble < compare
  const committed = /git add [^\n]*(?:\\\n[^\n]*)*app-tracks\.json/.test(lines.join('\n'))
  return [
    ...(ordered ? [] : [`${PUBLISH_WORKFLOW} does not assemble the builds after building them`]),
    ...(guard !== -1 && (assemble === -1 || guard < assemble)
      ? []
      : [`${PUBLISH_WORKFLOW} does not run check-app-tracks before it assembles the builds`]),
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

const git = (...args: readonly string[]): string | null => gitOutput(ROOT, ...args)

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

async function main(): Promise<number> {
  const tracks = parseAppTracks(readFileSync(join(ROOT, APP_TRACKS_FILE), 'utf8'))
  const base = baseCommit()
  const steps: readonly TrackStep[] = [
    ...(base === null
      ? []
      : [
          { name: base.slice(0, 10), tracks: tracksAt(ROOT, base) },
          ...trackSteps(ROOT, `${base}..HEAD`),
        ]),
    { name: 'the working tree', tracks },
  ]
  const past = base === null ? [] : trackSteps(ROOT, base).map((step) => step.tracks)
  const findings = [
    ...packageFindings(ROOT, tracks),
    ...workflowFindings(tracks, readFileSync(join(ROOT, PUBLISH_WORKFLOW), 'utf8')),
    ...stepFindings(steps, past),
    ...(await addedFindings(ROOT, steps, fetchFromNpm)),
  ]
  if (findings.length > 0) {
    console.error(`check-app-tracks: ${APP_TRACKS_FILE} is changed only by \`npm run app-tracks\`:`)
    for (const finding of findings) console.error(`  ${finding}`)
    return 1
  }
  console.log(
    `check-app-tracks: ${Object.keys(tracks.apps).length} tracked app(s), every change is one step`,
  )
  return 0
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename)
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`check-app-tracks: ${error instanceof Error ? error.message : String(error)}`)
      process.exit(1)
    },
  )
