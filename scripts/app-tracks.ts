#!/usr/bin/env tsx
/**
 * The stable and beta builds of the native apps, over `app-tracks.json` (planning#909).
 *
 *   npm run app-tracks -- status
 *   npm run app-tracks -- track <appId> <packages/addon-…> <dist/rn-app[/<app>]> [--beta-only]
 *   npm run app-tracks -- assemble <packages/a,packages/b>   the publish run, after the build
 *   npm run app-tracks -- promote <appId> --out <file>       the promotion run
 *   npm run app-tracks -- restore <appId> <version> --out <file>   back to an earlier stable build
 *
 * `promote` and `restore` write the new `app-tracks.json` and the addon's changelog, and leave the
 * package to publish in a temporary directory, whose path they write to `<file>` (empty when npm already
 * serves the change). They publish nothing themselves.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  assemblePackage,
  type Promotion,
  repackPromotion,
  repackRestore,
  trackApp,
} from './lib/app-track-packages'
import {
  APP_TRACKS_FILE,
  type AppTracks,
  type BuildRef,
  parseAppTracks,
  printAppTracks,
  sameBytes,
  trackedApp,
} from './lib/app-tracks'
import { trackSteps } from './lib/app-tracks-history'
import { fetchFromNpm } from './lib/npm-package'

const ROOT = resolve(import.meta.dirname, '..')
const FILE = join(ROOT, APP_TRACKS_FILE)
const USAGE =
  'usage: app-tracks status | track <appId> <package> <dir> | assemble <packages> | promote <appId> --out <file> | restore <appId> <version> --out <file>'

const nameOf = (ref: BuildRef | null): string => ref?.version ?? 'none'

function statusLines({ apps }: AppTracks): readonly string[] {
  const lines = Object.entries(apps).map(([id, { stable, beta }]) =>
    sameBytes(stable, beta) || beta === null
      ? `${id}: stable ${nameOf(stable)}, no other beta`
      : `${id}: stable ${nameOf(stable)}, beta ${nameOf(beta)}`,
  )
  return lines.length === 0 ? ['no app is tracked: every app has one build'] : lines
}

async function run(args: readonly string[]): Promise<number> {
  const [command, first, second, third, fourth] = args
  const date = new Date().toISOString().slice(0, 10)
  const tracks = parseAppTracks(readFileSync(FILE, 'utf8'))
  const save = (next: AppTracks): void => {
    writeFileSync(FILE, printAppTracks(next))
    for (const line of statusLines(next)) console.log(line)
  }
  const finish = (appId: string, { tracks: next, changelog, repacked }: Promotion, out: string) => {
    writeFileSync(out, repacked?.dir ?? '')
    if (changelog !== null)
      writeFileSync(join(ROOT, trackedApp(next, appId).package, 'CHANGELOG.md'), changelog)
    console.log(
      repacked === null
        ? `${appId}: npm already serves this change`
        : `to publish: ${repacked.name}@${repacked.version}`,
    )
    save(next)
  }
  if (command === 'status') {
    for (const line of statusLines(tracks)) console.log(line)
    return 0
  }
  if (command === 'track' && first && second && third) {
    const app = { id: first, package: second, dir: third }
    save(await trackApp(ROOT, tracks, app, args.includes('--beta-only'), fetchFromNpm))
    return 0
  }
  if (command === 'assemble' && first !== undefined) {
    let next = tracks
    for (const dir of first.split(',').filter(Boolean))
      next = await assemblePackage(ROOT, dir, next, fetchFromNpm)
    save(next)
    return 0
  }
  if (command === 'promote' && first && second === '--out' && third) {
    finish(first, await repackPromotion(ROOT, tracks, first, fetchFromNpm, date), third)
    return 0
  }
  if (command === 'restore' && first && second && third === '--out' && fourth) {
    const past = trackSteps(ROOT, 'HEAD').map((step) => step.tracks)
    const change = await repackRestore(ROOT, tracks, first, second, past, fetchFromNpm, date)
    finish(first, change, fourth)
    return 0
  }
  console.error(USAGE)
  return 2
}

run(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`app-tracks: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  },
)
