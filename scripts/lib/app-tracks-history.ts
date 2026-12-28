/** `app-tracks.json` as git remembers it: one state per commit that touched it, the oldest first. */
import { execFileSync } from 'node:child_process'
import { APP_TRACKS_FILE, type AppTracks, parseAppTracks } from './app-tracks'

/** One state of the file after another, each with the name of what made it. */
export interface TrackStep {
  readonly name: string
  readonly tracks: AppTracks
}

export function gitOutput(root: string, ...args: readonly string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}

/** The file as `commit` has it; a commit from before the file names no app. */
export function tracksAt(root: string, commit: string): AppTracks {
  const text = gitOutput(root, 'show', `${commit}:${APP_TRACKS_FILE}`)
  return text === null ? { apps: {} } : parseAppTracks(text)
}

/** The states the commits of `range` (`HEAD`, `a..b`) left. */
export function trackSteps(root: string, range: string): readonly TrackStep[] {
  const args = ['log', '--first-parent', '--reverse', '--format=%H', range, '--', APP_TRACKS_FILE]
  const commits = gitOutput(root, ...args)
  if (commits === null) throw new Error(`git cannot list the commits of ${range}`)
  return commits
    .split('\n')
    .filter(Boolean)
    .map((commit) => ({ name: commit.slice(0, 10), tracks: tracksAt(root, commit) }))
}
