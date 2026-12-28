import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addedFindings, packageFindings, stepFindings, workflowFindings } from '../check-app-tracks'
import { type FetchPackage, trackApp } from '../lib/app-track-packages'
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
      'odd: calendar: the new stable build is not the beta that was there, nor an earlier stable build',
    ])
  })
})

describe('check-app-tracks: a return to an older build, and a mistake taken back', () => {
  it('passes a stable build the file named before, in the steps or earlier', () => {
    const base = step('base', tracks('ab', 'cd'))
    const promotion = step('promotion', tracks('bb', 'cd'))
    const back = step('back', tracks('ab', 'cd'))
    expect(stepFindings([base, promotion, back])).toEqual([])
    expect(stepFindings([promotion, back], [base.tracks])).toEqual([])
    expect(stepFindings([promotion, back])).toHaveLength(1)
  })
  it('passes a refused step once a later one put the app back, and still names the others', () => {
    const base = step('base', tracks('ab', 'cd'))
    const odd = step('odd', tracks('eb', 'fd'))
    expect(stepFindings([base, odd, step('revert', tracks('ab', 'cd'))])).toEqual([])
    expect(stepFindings([base, odd, step('half', tracks('ab', 'fd'))])).toEqual([
      expect.stringContaining('odd: intercom'),
    ])
  })
  it('does not learn an older stable build from a step that was taken back', () => {
    const base = step('base', tracks('ab', 'cd'))
    const odd = step('odd', tracks('eb', 'cd'))
    const again = step('again', tracks('eb', 'cd'))
    expect(stepFindings([base, odd, step('revert', base.tracks), again])).toEqual([
      expect.stringContaining('again: calendar'),
    ])
  })
})

describe('check-app-tracks: an app added to the file', () => {
  let npm = ''
  beforeEach(() => {
    npm = mkdtempSync(join(tmpdir(), 'check-app-tracks-spec-'))
    const dir = join(npm, 'dist/rn-app/calendar')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(npm, 'package.json'), '{"name":"x","version":"1.0.0"}')
    writeFileSync(join(dir, 'index.native.js'), 'native')
    writeFileSync(join(dir, 'index.web.js'), 'web')
    writeFileSync(join(dir, 'build.json'), '{"hostApi":25,"nativeModules":["react"]}')
  })
  afterEach(() => rmSync(npm, { recursive: true, force: true }))
  const fetch: FetchPackage = async (_name, version) =>
    version === 'latest' || version === '1.0.0' ? npm : null
  const calendar = {
    id: 'calendar',
    package: 'packages/addon-core-apps',
    dir: 'dist/rn-app/calendar',
  }

  it('passes when it is what `track` writes, and is refused when written by hand', async () => {
    const base = step('base', { apps: {} })
    const real = await trackApp(ROOT, base.tracks, calendar, false, fetch)
    const none = await trackApp(ROOT, base.tracks, calendar, true, fetch)
    expect(await addedFindings(ROOT, [base, step('track', real)], fetch)).toEqual([])
    expect(await addedFindings(ROOT, [base, step('track', none)], fetch)).toEqual([])

    const byHand = (over: Partial<BuildRef>): AppTracks => {
      const build = { ...ref('a'), ...over }
      return { apps: { calendar: { ...app('calendar', 'a', 'a'), stable: build, beta: build } } }
    }
    const findings = await Promise.all(
      [byHand({}), byHand({ published: '9.9.9' })].map((state) =>
        addedFindings(ROOT, [base, step('hand', state)], fetch),
      ),
    )
    expect(findings).toEqual([
      [expect.stringContaining('hand: calendar')],
      [expect.stringContaining('hand: calendar')],
    ])
  })
})

describe('check-app-tracks: the publish run', () => {
  const good = [
    'run: npx nx run-many -t build',
    'run: npx tsx scripts/check-app-tracks.ts --base "$BASE"',
    'run: npx tsx scripts/app-tracks.ts assemble "$PKGS"',
    'run: node scripts/ci/publish-output.mjs --from-env',
    'git add packages/*/package.json \\',
    '  docs/reference app-tracks.json',
  ]
  it('must put the stable builds back between the build and the comparison, and commit the file', () => {
    const some = tracks('ab', 'cd')
    expect(workflowFindings(some, good.join('\n'))).toEqual([])
    const [build, guard, assemble, compare, ...commit] = good
    expect(
      workflowFindings(some, [build, guard, compare, assemble, ...commit].join('\n')),
    ).toHaveLength(1)
    expect(workflowFindings(some, [build, assemble, compare, ...commit].join('\n'))).toEqual([
      expect.stringContaining('check-app-tracks'),
    ])
    expect(
      workflowFindings(some, [build, assemble, guard, compare, ...commit].join('\n')),
    ).toHaveLength(1)
    expect(
      workflowFindings(some, [build, guard, `# ${assemble}`, compare].join('\n')),
    ).toHaveLength(2)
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
