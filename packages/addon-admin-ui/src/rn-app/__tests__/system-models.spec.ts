import { describe, expect, it } from 'vitest'
import { parsePackageUpdates } from '../home/home-schemas.js'
import {
  buildGrantGroups,
  dayText,
  deviceAccessOf,
  grantsAfterToggle,
  newUserProblem,
  roleChangeOf,
  secondsSince,
  sessionsOfUser,
  sortSessions,
  type GrantRow,
} from '../system/access-model.js'
import {
  addonJobAfterCallError,
  addonJobAfterResult,
  isAddonJobRunning,
  startedAddonJob,
} from '../system/addon-job-model.js'
import {
  buildAddonRows,
  filterAddonRows,
  settingsCapsOf,
  updateTargetOf,
} from '../system/addons-model.js'
import {
  INITIAL_LOG_FILTERS,
  LOG_PAGE_LIMIT,
  deviceFilterOf,
  isRingSource,
  logLinesOf,
  logQueryInput,
} from '../system/logs-model.js'
import {
  parseFeatureCatalog,
  parseInstalledAddons,
  parseLogPage,
  parseRoleOverrides,
  parseSessions,
  parseSettingsIndex,
  parseUsers,
  type GrantItem,
} from '../system/system-schemas.js'
import {
  RAW_ADDONS,
  RAW_ADDON_UPDATES,
  RAW_CATALOG,
  RAW_LOG_PAGE,
  RAW_ROLE_OVERRIDES,
  RAW_SESSIONS,
  RAW_SETTINGS_INDEX,
  RAW_USERS,
} from './system-fixtures.js'

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('fixture did not parse')
  return value
}

const addons = must(parseInstalledAddons(RAW_ADDONS))
const updates = must(parsePackageUpdates(RAW_ADDON_UPDATES))
const users = must(parseUsers(RAW_USERS))
const [admin, viewer, odd] = [must(users[0]), must(users[1]), must(users[2])]
const catalog = must(parseFeatureCatalog(RAW_CATALOG))
const roleOverrides = must(parseRoleOverrides(RAW_ROLE_OVERRIDES))
const all = (): boolean => true

describe('addon rows', () => {
  const rows = buildAddonRows(addons, updates)
  it('sorts by name and gives each its status and its package update', () => {
    expect(rows.map((r) => [r.addon.id, r.status, r.update?.latestVersion ?? null])).toEqual([
      ['auth', 'online', null],
      ['mqtt', 'failed', '1.0.0'],
      ['pipeline', 'online', '2.1.0'],
    ])
  })
  it('updates not known yet are no update, never a guess', () => {
    expect(buildAddonRows(addons, null).every((r) => r.update === null)).toBe(true)
  })
  it('an addon with no runner reported is unknown, not offline', () => {
    const bare = must(
      parseInstalledAddons([{ manifest: { id: 'a', packageName: 'p', packageVersion: '1' } }]),
    )
    expect(buildAddonRows(bare, null)[0]?.status).toBe('unknown')
  })
  it('a held update has no version to install', () => {
    const target = (id: string): string | null =>
      updateTargetOf(must(rows.find((r) => r.addon.id === id)))
    expect(target('pipeline')).toBe('2.1.0')
    expect(target('mqtt')).toBeNull()
    expect(target('auth')).toBeNull()
  })
  it('filters combine, and the search reads name, id and package', () => {
    expect(filterAddonRows(rows, ['updates'], all).map((r) => r.addon.id)).toEqual([
      'mqtt',
      'pipeline',
    ])
    expect(filterAddonRows(rows, ['updates', 'problems'], all).map((r) => r.addon.id)).toEqual([
      'mqtt',
    ])
    expect(
      filterAddonRows(rows, [], (text) => text.includes('addon-auth')).map((r) => r.addon.id),
    ).toEqual(['auth'])
  })
  it('only cluster-wide settings make a form, one per capability', () => {
    const index = must(parseSettingsIndex(RAW_SETTINGS_INDEX))
    expect(settingsCapsOf(index, 'pipeline')).toEqual(['pipeline-settings'])
    expect(settingsCapsOf(index, 'auth')).toEqual([])
  })
})

describe('an addon update job', () => {
  const started = startedAddonJob('p', '2.0.0')
  it('runs with no percentage until the hub answers', () => {
    expect(started.state).toEqual({
      kind: 'running',
      progress: { kind: 'unknown' },
    })
    expect(isAddonJobRunning(started)).toBe(true)
    expect(isAddonJobRunning(null)).toBe(false)
  })
  it('a refusal is a failed job with the hub’s reason', () => {
    expect(addonJobAfterResult(started, { success: false, error: 'held' }).state).toEqual({
      kind: 'failed',
      error: { name: 'update-refused', message: 'held' },
    })
    expect(addonJobAfterResult(started, { success: true, error: null }).state.kind).toBe(
      'succeeded',
    )
  })
  it('a call that threw is a failed job, not a running one', () => {
    expect(addonJobAfterCallError(started, 'offline').state).toEqual({
      kind: 'failed',
      error: { name: 'call-failed', message: 'offline' },
    })
  })
})

describe('log filters', () => {
  it('no filter asks for the level and the page size only', () => {
    expect(logQueryInput(INITIAL_LOG_FILTERS)).toEqual({
      level: 'info',
      limit: LOG_PAGE_LIMIT,
    })
  })
  it('an addon and a device become tags, the device as a number', () => {
    expect(logQueryInput({ level: 'warn', addonId: 'pipeline', deviceText: ' 7 ' })).toEqual({
      level: 'warn',
      limit: LOG_PAGE_LIMIT,
      tags: { addonId: 'pipeline', deviceId: 7 },
    })
  })
  it('text that is not a device id sends no read', () => {
    expect(deviceFilterOf('cam')).toEqual({ kind: 'invalid' })
    expect(deviceFilterOf('-1')).toEqual({ kind: 'invalid' })
    expect(logQueryInput({ ...INITIAL_LOG_FILTERS, deviceText: 'cam' })).toBeNull()
  })
  it('lines are exactly the page, oldest first', () => {
    const lines = logLinesOf(must(parseLogPage(RAW_LOG_PAGE)))
    expect(lines).toEqual([
      {
        id: 'l1',
        time: '2026-03-01T10:00:01.000Z',
        level: 'info',
        message: 'first line',
        scope: 'pipeline',
      },
      {
        id: 'l2',
        time: '2026-03-01T10:00:02.000Z',
        level: 'error',
        message: 'second line',
        scope: 'pipeline',
      },
    ])
  })
  it('knows the hub’s own memory from a log destination', () => {
    expect(isRingSource('ring')).toBe(true)
    expect(isRingSource('winston-logging')).toBe(false)
  })
})

describe('roles and device access', () => {
  it('summarises which devices a person sees', () => {
    expect(deviceAccessOf(admin)).toEqual({ kind: 'admin' })
    expect(deviceAccessOf(viewer)).toEqual({ kind: 'devices', count: 1 })
    expect(deviceAccessOf(odd)).toEqual({ kind: 'unknown' })
    expect(deviceAccessOf({ ...viewer, grants: [] })).toEqual({ kind: 'none' })
    expect(deviceAccessOf({ ...viewer, grants: [{ kind: 'all-devices' }] })).toEqual({
      kind: 'all',
    })
  })
  it('a viewer with a password can become an administrator', () => {
    expect(roleChangeOf(viewer)).toEqual({
      role: 'admin',
      isAdmin: true,
      access: { kind: 'admin' },
    })
  })
  it('an account without a password is never offered administrator', () => {
    expect(roleChangeOf(odd)).toBeNull()
  })
  it('an administrator becomes a viewer of every device, or keeps the grants on record', () => {
    expect(roleChangeOf(admin)?.access).toEqual({
      kind: 'grants',
      items: [{ kind: 'all-devices' }],
    })
    const kept: readonly GrantItem[] = [{ kind: 'device', deviceId: 3 }]
    expect(roleChangeOf({ ...admin, grants: kept })?.access).toEqual({
      kind: 'grants',
      items: kept,
    })
    expect(roleChangeOf({ ...admin, grants: null })).toBeNull()
  })
})

describe('permissions', () => {
  const groups = buildGrantGroups(catalog, roleOverrides, must(viewer.grants))
  const row = (id: string): GrantRow =>
    must(groups.flatMap((g) => [g.root, ...g.features]).find((r) => r?.entry.id === id))

  it('groups by app, the root apart from the features', () => {
    expect(groups.map((g) => [g.appId, g.root?.entry.id, g.features.length])).toEqual([
      ['net-tools', 'net-tools', 2],
    ])
  })
  it('the person’s override wins, then the role’s, then the addon default', () => {
    expect(row('net-tools.use')).toMatchObject({
      defaultOn: false,
      on: true,
      overridden: true,
    })
    expect(row('net-tools.scan')).toMatchObject({
      defaultOn: false,
      on: false,
      overridden: false,
    })
    expect(row('net-tools')).toMatchObject({
      defaultOn: false,
      on: false,
      overridden: false,
    })
  })
  it('flipping back to the default removes the override and keeps every other item', () => {
    expect(grantsAfterToggle(must(viewer.grants), row('net-tools.use'))).toEqual([
      { kind: 'device', deviceId: 7 },
    ])
  })
  it('flipping away from the default stores one override', () => {
    expect(grantsAfterToggle(must(viewer.grants), row('net-tools.scan'))).toEqual([
      { kind: 'device', deviceId: 7 },
      { kind: 'feature', featureId: 'net-tools.use', effect: 'grant' },
      { kind: 'feature', featureId: 'net-tools.scan', effect: 'grant' },
    ])
  })
})

describe('sessions and new accounts', () => {
  const sessions = must(parseSessions(RAW_SESSIONS))
  it('sorts most recently used first and picks one person’s', () => {
    expect(sortSessions(sessions).map((s) => s.id)).toEqual(['s-mine', 's-old'])
    expect(sessionsOfUser(sessions, 'u-viewer').map((s) => s.id)).toEqual(['s-old'])
  })
  it('refuses a new account the hub would refuse', () => {
    expect(newUserProblem('  ', 'longenough')).toBe('username-required')
    expect(newUserProblem('a\u0007b', 'longenough')).toBe('username-invalid')
    expect(newUserProblem('vera', 'short')).toBe('password-short')
    expect(newUserProblem('vera', 'longenough')).toBeNull()
  })
  it('formats moments', () => {
    expect(secondsSince(1_000, 61_000)).toBe(60)
    expect(secondsSince(5_000, 1_000)).toBe(0)
    expect(dayText(Date.UTC(2026, 2, 1))).toBe('2026-03-01')
    expect(dayText(null)).toBeNull()
  })
})
