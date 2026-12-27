#!/usr/bin/env tsx
/**
 * The stable and beta builds of the native apps, over `app-tracks.json` (planning#909).
 *
 *   npm run app-tracks -- status
 *   npm run app-tracks -- track <appId> <packages/addon-…> <dist/rn-app[/<app>]> [--beta-only]
 *   npm run app-tracks -- assemble <packages/a,packages/b>   the publish run, after the build
 *   npm run app-tracks -- promote <appId> --out <file>       the promotion run
 *
 * `promote` writes the new `app-tracks.json` and leaves the package to publish in a temporary
 * directory, whose path it writes to `<file>` (empty when npm already serves the promotion). It
 * publishes nothing itself.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  assemblePackage,
  type FetchPackage,
  repackPromotion,
  trackApp,
} from './lib/app-track-packages'
import {
  APP_TRACKS_FILE,
  type AppTracks,
  type BuildRef,
  parseAppTracks,
  printAppTracks,
  sameBytes,
} from './lib/app-tracks'

const ROOT = resolve(import.meta.dirname, '..')
const FILE = join(ROOT, APP_TRACKS_FILE)
const USAGE =
  'usage: app-tracks status | track <appId> <package> <dir> | assemble <packages> | promote <appId> --out <file>'

/** npm serves the tarball; `latest` is asked of the registry, not of the local cache. */
const fetchFromNpm: FetchPackage = async (name, version) => {
  const to = mkdtempSync(join(tmpdir(), 'app-tracks-'))
  const args = ['pack', `${name}@${version}`, '--ignore-scripts', '--prefer-online']
  execFileSync('npm', [...args, '--pack-destination', to], {
    cwd: to,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const tarball = readdirSync(to).find((file) => file.endsWith('.tgz'))
  if (tarball === undefined) throw new Error(`npm pack ${name}@${version} left no tarball`)
  mkdirSync(join(to, 'unpacked'))
  execFileSync('tar', ['-xzf', join(to, tarball), '-C', join(to, 'unpacked')])
  return join(to, 'unpacked', 'package')
}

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
  const [command, first, second, third] = args
  const tracks = parseAppTracks(readFileSync(FILE, 'utf8'))
  const save = (next: AppTracks): void => {
    writeFileSync(FILE, printAppTracks(next))
    for (const line of statusLines(next)) console.log(line)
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
    const date = new Date().toISOString().slice(0, 10)
    const { tracks: next, repacked } = await repackPromotion(
      ROOT,
      tracks,
      first,
      fetchFromNpm,
      date,
    )
    writeFileSync(third, repacked?.dir ?? '')
    console.log(
      repacked === null
        ? `${first}: npm already serves this promotion`
        : `to publish: ${repacked.name}@${repacked.version}`,
    )
    save(next)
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
