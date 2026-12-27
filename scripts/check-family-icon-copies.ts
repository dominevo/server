#!/usr/bin/env tsx
/**
 * The app icons shipped with `@dominevo/develop` are the icons the apps really serve.
 *
 * `packages/develop/icons/` holds copies, for an addon author who has no
 * checkout: `preview_icons` draws a new icon beside them. A spec in `develop`
 * cannot keep them equal, because a change to an app's own icon does not make
 * `develop` an affected project (the Cameras icon affects no project at all). So
 * this runs in the guard list CI and verify:push always run
 * (`scripts/ci/run-barrel-guards.sh`).
 *
 * To fix a finding, copy the original over the copy.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { FAMILY_ICONS } from '../packages/develop/src/icons/family'

export const COPIES_DIR = 'packages/develop/icons'

/** Icon id → the file the app serves. */
export const SOURCES: Readonly<Record<string, string>> = {
  cameras: 'packages/addon-pipeline-orchestrator/assets/viewer/app-icon.svg',
  admin: 'packages/addon-admin-ui/assets/app-icon.svg',
  dashboards: 'packages/addon-admin-ui/assets/dashboards-app-icon.svg',
  media: 'packages/addon-media-library/assets/app-icon.svg',
  notifications: 'packages/addon-post-analysis/assets/notifications-app-icon.svg',
  'net-tools': 'packages/addon-net-tools/assets/icon.svg',
  chat: 'packages/addon-ai/assets/chat-icon.svg',
  calendar: 'packages/system/assets/calendars/app-icon.svg',
  intercom: 'packages/system/assets/provider-personal-devices/app-icon.svg',
}

function pairProblem(root: string, id: string): string | null {
  const original = SOURCES[id]
  if (original === undefined) return `${id}: no original is named in SOURCES`
  const copy = `${COPIES_DIR}/${id}.svg`
  for (const file of [original, copy]) {
    if (!existsSync(path.join(root, file))) return `${file} is missing`
  }
  const same = readFileSync(path.join(root, original)).equals(readFileSync(path.join(root, copy)))
  return same ? null : `${copy} differs from ${original}: cp ${original} ${copy}`
}

export function copyProblems(root: string, ids: readonly string[]): readonly string[] {
  const unlisted = readdirSync(path.join(root, COPIES_DIR))
    .filter((file) => !ids.includes(path.basename(file, '.svg')))
    .map((file) => `${COPIES_DIR}/${file} is not in FAMILY_ICONS`)
  return [...ids.flatMap((id) => pairProblem(root, id) ?? []), ...unlisted]
}

function main(): void {
  const problems = copyProblems(
    path.resolve(import.meta.dirname, '..'),
    FAMILY_ICONS.map((icon) => icon.id),
  )
  if (problems.length > 0) {
    console.error(
      '✘ check-family-icon-copies: the shipped app icons are not the ones the apps serve',
    )
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exit(1)
  }
  console.log(`✔ check-family-icon-copies: ${FAMILY_ICONS.length} copies equal the apps' own icons`)
}

if (import.meta.filename === process.argv[1]) main()
