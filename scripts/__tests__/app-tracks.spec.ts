/** A beta release and a promotion, from the build to the list a phone reads (planning#909). */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { AppDeclaration, AppInfo } from '@dominevo/types'
import { readAppEntry } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { aggregateApps } from '../../packages/system/src/builtins/apps-aggregator/aggregate-apps'
import {
  assemblePackage,
  type FetchPackage,
  repackPromotion,
  trackApp,
} from '../lib/app-track-packages'
import { type AppTracks, parseAppTracks, printAppTracks, trackChanges } from '../lib/app-tracks'

const PACKAGE = 'packages/addon-demo'
const NAME = '@dominevo/addon-demo'
const DATE = '2027-01-02'
const dirOf = (app: string): string => `dist/rn-app/${app}`

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'app-tracks-spec-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** npm: a directory per published version, handed out as copies. */
const npm = (): string => join(root, 'npm')
const published = (): readonly string[] =>
  readdirSync(npm()).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
const fetch: FetchPackage = async (_name, version) => {
  const to = mkdtempSync(join(root, 'fetched-'))
  cpSync(join(npm(), version === 'latest' ? (published().at(-1) ?? '') : version), to, {
    recursive: true,
  })
  return to
}
const publish = (dir: string): void => {
  const { version }: { version: string } = JSON.parse(
    readFileSync(join(dir, 'package.json'), 'utf8'),
  )
  cpSync(dir, join(npm(), version), { recursive: true })
}

/** What the build leaves in the workspace. */
function build(version: string, apps: Readonly<Record<string, string>>, hostApi = 25): void {
  const dir = join(root, PACKAGE)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const pkg = { name: NAME, version, dominevo: { requires: { server: `>=${version}` } } }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
  writeFileSync(
    join(dir, 'CHANGELOG.md'),
    `# Changelog\n\n## [Unreleased]\n\n## [${version}] - ${DATE}\n`,
  )
  mkdirSync(join(dir, 'dist'))
  writeFileSync(join(dir, 'dist/addon.js'), `hub half of ${version}`)
  for (const [app, code] of Object.entries(apps)) {
    const at = join(dir, dirOf(app))
    mkdirSync(at, { recursive: true })
    for (const file of ['index.native.js', 'index.web.js']) writeFileSync(join(at, file), code)
    writeFileSync(join(at, 'build.json'), JSON.stringify({ hostApi, nativeModules: ['react'] }))
  }
}

async function release(tracks: AppTracks): Promise<AppTracks> {
  const next = await assemblePackage(root, PACKAGE, tracks, fetch)
  publish(join(root, PACKAGE))
  return next
}

/** Both apps published before anything was tracked, then tracked. */
async function tracked(): Promise<AppTracks> {
  build('1.0.0', { calendar: 'cal-1', intercom: 'int-1' })
  publish(join(root, PACKAGE))
  let tracks: AppTracks = { apps: {} }
  for (const id of ['calendar', 'intercom'])
    tracks = await trackApp(root, tracks, { id, package: PACKAGE, dir: dirOf(id) }, false, fetch)
  return tracks
}

function files(dir: string): Readonly<Record<string, string>> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((file) => [relative(dir, file), readFileSync(file, 'utf8')]),
  )
}
const changedFiles = (from: string, to: string): readonly string[] => {
  const [a, b] = [files(join(npm(), from)), files(join(npm(), to))]
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]).sort()
}

/** The apps a phone is offered by a hub that installed that version. */
function listed(version: string): Promise<readonly AppInfo[]> {
  const declare = (id: string): readonly AppDeclaration[] => {
    const entry = readAppEntry(join(npm(), version), dirOf(id), 25)
    if (entry === null) return []
    const base = { reach: { kind: 'hub' }, adminOnly: false, nav: [], settings: null } as const
    const icon = { kind: 'glyph', name: 'box' } as const
    const label = { key: id, fallback: id }
    return [{ ...base, id, label, icon, entry, takesSharedSearch: false }]
  }
  const listApps = async () => ['calendar', 'intercom'].flatMap(declare)
  return aggregateApps([{ id: 'demo', listApps }], { isAdmin: true }, { warn: () => undefined })
}
const entries = async (version: string) =>
  Object.fromEntries((await listed(version)).map(({ app }) => [app.id, app.entry]))

describe('a beta release', () => {
  it('changes the beta of the app that was rebuilt, and nobody else sees a difference', async () => {
    const before = await tracked()
    const stable = await entries('1.0.0')
    build('1.0.1', { calendar: 'cal-2', intercom: 'int-1' }, 26)
    const after = await release(before)

    expect(trackChanges(before, after)).toEqual([{ kind: 'beta-released', appId: 'calendar' }])
    const now = await entries('1.0.1')
    expect(now.intercom).toEqual({ ...stable.intercom, nativeModules: ['react'] })
    expect(now.calendar).toEqual({
      ...stable.calendar,
      beta: {
        native: 'dist/rn-app/calendar/beta/index.native.js',
        web: 'dist/rn-app/calendar/beta/index.web.js',
        hostApi: 26,
        version: expect.stringMatching(/^1\.0\.1\+/),
        nativeModules: ['react'],
      },
    })
    const calendar = files(join(npm(), '1.0.1', dirOf('calendar')))
    expect(calendar['index.native.js']).toBe('cal-1')
    expect(calendar['beta/index.native.js']).toBe('cal-2')
  })

  it('that rebuilt the same bytes keeps the name of the beta, and the file as it is', async () => {
    const start = await tracked()
    build('1.0.1', { calendar: 'cal-2', intercom: 'int-1' })
    const before = await release(start)
    build('1.0.2', { calendar: 'cal-2', intercom: 'int-1' })
    expect(await release(before)).toEqual(before)
    expect(changedFiles('1.0.1', '1.0.2')).toEqual([
      'CHANGELOG.md',
      'dist/addon.js',
      'package.json',
    ])
  })

  it('refuses bytes that are not the ones the file names, and a package assembled twice', async () => {
    const before = await tracked()
    build('1.0.1', { calendar: 'cal-2', intercom: 'int-1' })
    writeFileSync(join(npm(), '1.0.0', dirOf('calendar'), 'index.web.js'), 'something else')
    await expect(assemblePackage(root, PACKAGE, before, fetch)).rejects.toThrow('does not carry')
    writeFileSync(join(npm(), '1.0.0', dirOf('calendar'), 'index.web.js'), 'cal-1')
    build('1.0.1', { calendar: 'cal-2', intercom: 'int-1' })
    await assemblePackage(root, PACKAGE, before, fetch)
    await expect(assemblePackage(root, PACKAGE, before, fetch)).rejects.toThrow('already assembled')
  })
})

describe('a promotion', () => {
  async function withTwoBetas(): Promise<AppTracks> {
    const tracks = await tracked()
    build('1.0.1', { calendar: 'cal-2', intercom: 'int-2' }, 26)
    return release(tracks)
  }

  it('changes the stable build of the named app and nothing else, unreleased work included', async () => {
    const before = await withTwoBetas()
    const was = await entries('1.0.1')
    build('1.0.1', { calendar: 'cal-3', intercom: 'int-3' }, 30)
    const { tracks, repacked } = await repackPromotion(root, before, 'calendar', fetch, DATE)
    expect(repacked).toMatchObject({ name: NAME, version: '1.0.2' })
    publish(repacked?.dir ?? '')

    expect(trackChanges(before, tracks)).toEqual([{ kind: 'promoted', appId: 'calendar' }])
    expect(changedFiles('1.0.1', '1.0.2')).toEqual([
      'CHANGELOG.md',
      'dist/rn-app/calendar/build.json',
      'dist/rn-app/calendar/index.native.js',
      'dist/rn-app/calendar/index.web.js',
      'package.json',
    ])
    const [from, to] = [files(join(npm(), '1.0.1')), files(join(npm(), '1.0.2'))]
    expect(JSON.parse(to['package.json'] ?? '')).toEqual({
      ...JSON.parse(from['package.json'] ?? ''),
      version: '1.0.2',
    })
    const now = await entries('1.0.2')
    expect(now.intercom).toEqual(was.intercom)
    const calendar = was.calendar
    if (calendar?.kind !== 'rn-plugin' || !('native' in calendar))
      throw new Error('no stable build')
    const { beta, ...old } = calendar
    expect(now.calendar).toEqual({ ...old, ...beta, native: old.native, web: old.web })
  })

  it('run again after a publish whose record was lost, publishes nothing and returns the same file', async () => {
    const before = await withTwoBetas()
    const first = await repackPromotion(root, before, 'calendar', fetch, DATE)
    publish(first.repacked?.dir ?? '')
    expect(await repackPromotion(root, before, 'calendar', fetch, DATE)).toEqual({
      tracks: first.tracks,
      repacked: null,
    })
  })

  it('is followed by a publish that keeps the promoted build stable', async () => {
    const first = await repackPromotion(root, await withTwoBetas(), 'calendar', fetch, DATE)
    publish(first.repacked?.dir ?? '')
    build('1.0.3', { calendar: 'cal-4', intercom: 'int-2' })
    await release(first.tracks)
    const calendar = files(join(npm(), '1.0.3', dirOf('calendar')))
    expect([calendar['index.native.js'], calendar['beta/index.native.js']]).toEqual([
      'cal-2',
      'cal-4',
    ])
  })

  it('is refused without a newer build, twice, and over a package that is not what the file says', async () => {
    const none = await tracked()
    await expect(repackPromotion(root, none, 'calendar', fetch, DATE)).rejects.toThrow(
      'already stable',
    )
    build('1.0.1', { calendar: 'cal-2', intercom: 'int-2' })
    const before = await release(none)
    const { tracks } = await repackPromotion(root, before, 'calendar', fetch, DATE)
    await expect(repackPromotion(root, tracks, 'calendar', fetch, DATE)).rejects.toThrow(
      'already stable',
    )
    writeFileSync(join(npm(), '1.0.1', dirOf('intercom'), 'index.web.js'), 'other')
    await expect(repackPromotion(root, before, 'calendar', fetch, DATE)).rejects.toThrow('intercom')
  })
})

describe('an app never promoted', () => {
  it('is listed with its beta alone, and with both fields once promoted', async () => {
    build('1.0.0', { calendar: 'cal-1' })
    const app = { id: 'calendar', package: PACKAGE, dir: dirOf('calendar') }
    const tracks = await release(await trackApp(root, { apps: {} }, app, true, fetch))
    const { calendar } = await entries('1.0.0')
    expect(calendar).toEqual({ kind: 'rn-plugin', beta: expect.any(Object) })
    const { repacked } = await repackPromotion(root, tracks, 'calendar', fetch, DATE)
    publish(repacked?.dir ?? '')
    expect((await entries('1.0.1')).calendar).toMatchObject({ native: expect.any(String) })
    expect((await entries('1.0.1')).calendar).not.toHaveProperty('beta')
  })
})

describe('what one commit may do to the file', () => {
  it('names each change, and refuses the ones no step makes', async () => {
    const before = await tracked()
    build('1.0.1', { calendar: 'cal-2', intercom: 'int-2' })
    const betas = await release(before)
    const { calendar, intercom } = betas.apps
    if (calendar === undefined || intercom === undefined) throw new Error('not tracked')
    const after = (apps: AppTracks['apps']) =>
      trackChanges(betas, { apps: { ...betas.apps, ...apps } }).map((c) =>
        c.kind === 'refused' ? c.reason : c.kind,
      )
    const promotedCalendar = { ...calendar, stable: calendar.beta }
    const alone = 'a promotion changes one app alone'
    expect(trackChanges({ apps: {} }, before).map((c) => c.kind)).toEqual(['added', 'added'])
    expect(after({ calendar: promotedCalendar })).toEqual(['promoted'])
    expect(
      after({ calendar: promotedCalendar, intercom: { ...intercom, stable: intercom.beta } }),
    ).toEqual([alone, alone])
    expect(
      after({ calendar: promotedCalendar, intercom: { ...intercom, beta: intercom.stable } }),
    ).toEqual([alone, 'beta-released'])
    expect(after({ calendar: { ...calendar, stable: intercom.beta } })).toEqual([
      expect.stringContaining('not the beta'),
    ])
    expect(after({ calendar: { ...calendar, stable: null, beta: null } })).toEqual([
      expect.stringContaining('together'),
    ])
    expect(trackChanges(betas, { apps: { calendar } })).toMatchObject([{ kind: 'refused' }])
    expect(parseAppTracks(printAppTracks(betas))).toEqual(betas)
  })
})
