import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { packageFindings, stepFindings, workflowFindings } from '../check-app-tracks'
import type { AppTracks, BuildRef, TrackedApp } from '../lib/app-tracks'

const ROOT = resolve(import.meta.dirname, '..', '..')

const ref = (letter: string): BuildRef => ({
  published: '1.0.0',
  dir: 'dist/rn-app/calendar',
  version: `1.0.0+${letter}`,
  hostApi: 25,
  nativeModules: ['react'],
  native: { sha256: letter.repeat(64), bytes: 1 },
  web: { sha256: letter.repeat(64), bytes: 1 },
})
const app = (id: string, stable: string, beta: string): TrackedApp => ({
  package: 'packages/addon-core-apps',
  dir: `dist/rn-app/${id}`,
  stable: ref(stable),
  beta: ref(beta),
})
const tracks = (calendar: string, intercom: string): AppTracks => ({
  apps: {
    calendar: app('calendar', calendar[0] ?? '', calendar[1] ?? ''),
    intercom: app('intercom', intercom[0] ?? '', intercom[1] ?? ''),
  },
})
const step = (name: string, state: AppTracks) => ({ name, tracks: state })

describe('check-app-tracks: the steps', () => {
  it('passes a beta release, then a promotion, each in its own commit', () => {
    expect(
      stepFindings([
        step('base', tracks('aa', 'cc')),
        step('beta', tracks('ab', 'cd')),
        step('promotion', tracks('bb', 'cd')),
      ]),
    ).toEqual([])
  })
  it('names the commit that moved two apps, or a stable build that was no beta', () => {
    expect(
      stepFindings([
        step('base', tracks('ab', 'cd')),
        step('two', tracks('bb', 'dd')),
        step('odd', tracks('eb', 'dd')),
      ]),
    ).toEqual([
      'two: calendar: a promotion changes one app alone',
      'two: intercom: a promotion changes one app alone',
      'odd: calendar: the new stable build is not the beta that was there',
    ])
  })
})

describe('check-app-tracks: the publish run', () => {
  const good = [
    'run: npx nx run-many -t build',
    'run: npx tsx scripts/app-tracks.ts assemble "$PKGS"',
    'run: node scripts/ci/publish-output.mjs --from-env',
    'git add packages/*/package.json \\',
    '  docs/reference app-tracks.json',
  ]
  it('must put the stable builds back between the build and the comparison, and commit the file', () => {
    const some = tracks('ab', 'cd')
    expect(workflowFindings(some, good.join('\n'))).toEqual([])
    const [build, assemble, compare, ...commit] = good
    expect(workflowFindings(some, [build, compare, assemble, ...commit].join('\n'))).toHaveLength(1)
    expect(workflowFindings(some, [build, `# ${assemble}`, compare].join('\n'))).toHaveLength(2)
  })
  it('is not asked for anything while no app is tracked', () => {
    expect(workflowFindings({ apps: {} }, '')).toEqual([])
  })
})

describe('check-app-tracks: the addons', () => {
  it('knows the apps this repository builds, and refuses a directory nothing writes', () => {
    expect(packageFindings(ROOT, tracks('ab', 'cd'))).toEqual([])
    const calendar = app('calendar', 'a', 'b')
    expect(
      packageFindings(ROOT, {
        apps: {
          a: { ...calendar, dir: 'dist/rn-app/nothing' },
          b: { ...calendar, package: 'packages/addon-none' },
          c: { ...calendar, package: 'packages/addon-notifiers' },
        },
      }),
    ).toEqual([
      expect.stringContaining('does not write'),
      expect.stringContaining('does not exist'),
      expect.stringContaining('does not write'),
      expect.stringContaining('readAppEntry'),
    ])
  })
  it('the file of this repository is well formed', () => {
    expect(readFileSync(join(ROOT, 'app-tracks.json'), 'utf8')).toContain('"apps"')
  })
})
