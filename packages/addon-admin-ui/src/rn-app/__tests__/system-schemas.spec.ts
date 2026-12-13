import { describe, expect, it } from 'vitest'
import {
  parseAddonActionResult,
  parseClusterAddonStatus,
  parseFeatureCatalog,
  parseInstalledAddons,
  parseLogPage,
  parseRoleOverrides,
  parseSessions,
  parseSettingsIndex,
  parseUsers,
} from '../system/system-schemas.js'
import {
  RAW_ADDONS,
  RAW_CATALOG,
  RAW_LOG_PAGE,
  RAW_PLACEMENT,
  RAW_ROLE_OVERRIDES,
  RAW_SESSIONS,
  RAW_SETTINGS_INDEX,
  RAW_USERS,
} from './system-fixtures.js'

describe('addons.list', () => {
  it('reads the manifest, the runner and the last error', () => {
    const addons = parseInstalledAddons(RAW_ADDONS)
    expect(addons?.map((a) => a.id)).toEqual(['pipeline', 'auth', 'mqtt'])
    expect(addons?.[0]).toMatchObject({
      name: 'Pipeline',
      packageVersion: '2.0.0',
      isProtected: false,
      process: { pid: 4242, mode: 'forked', state: 'running', reason: null },
      lastError: null,
    })
    expect(addons?.[1]?.isProtected).toBe(true)
    expect(addons?.[2]).toMatchObject({
      name: 'MQTT broker',
      healthPhase: 'failed',
      lastError: 'port 1883 in use',
      process: { pid: null, reason: 'exit 1' },
    })
  })
  it('an addon without a runner has none, it is not invented', () => {
    const [addon] =
      parseInstalledAddons([
        { manifest: { id: 'a', packageName: 'p', packageVersion: '1.0.0' } },
      ]) ?? []
    expect(addon).toMatchObject({
      name: 'a',
      process: null,
      healthPhase: null,
    })
  })
  it('one malformed row fails the whole read, it is not a shorter list', () => {
    expect(parseInstalledAddons([...RAW_ADDONS, { manifest: { id: 'x' } }])).toBeNull()
    expect(parseInstalledAddons({})).toBeNull()
  })
})

describe('the addon side reads', () => {
  it('placement is keyed by addon id', () => {
    expect(parseClusterAddonStatus(RAW_PLACEMENT)).toEqual({
      pipeline: {
        hubVersion: '2.0.0',
        nodes: [
          {
            nodeId: 'agent-1',
            nodeName: 'Garage',
            version: '1.9.0',
            status: 'running',
            synced: false,
          },
        ],
      },
    })
    expect(parseClusterAddonStatus({ pipeline: { nodes: [] } })).toBeNull()
  })
  it('the settings index keeps addon, capability and scope', () => {
    expect(parseSettingsIndex(RAW_SETTINGS_INDEX)).toHaveLength(3)
    expect(parseSettingsIndex([])).toBeNull()
  })
  it('only an explicit success:false is a refused action', () => {
    expect(parseAddonActionResult({ success: false, error: 'no' })).toEqual({
      success: false,
      error: 'no',
    })
    expect(parseAddonActionResult({ version: '1.0.0' }).success).toBe(true)
    expect(parseAddonActionResult(undefined).success).toBe(true)
  })
})

describe('logs.query', () => {
  it('reads the page and the source that answered', () => {
    const page = parseLogPage(RAW_LOG_PAGE)
    expect(page?.source).toBe('winston-logging')
    expect(page?.done).toBe(true)
    expect(page?.entries.map((e) => e.id)).toEqual(['l2', 'l1'])
    expect(page?.entries[0]?.deviceId).toBe(7)
    expect(page?.entries[1]).toMatchObject({
      scope: null,
      addonId: 'pipeline',
      level: 'info',
    })
  })
  it('a level this app does not know is still a line', () => {
    const page = parseLogPage({
      entries: [{ timestamp: 't', level: 'trace', message: 'm' }],
      source: 'ring',
      done: false,
    })
    expect(page?.entries).toEqual([
      {
        id: null,
        timestamp: 't',
        level: 'info',
        scope: null,
        message: 'm',
        addonId: null,
        deviceId: null,
      },
    ])
  })
  it('an answer without a source is malformed', () => {
    expect(parseLogPage({ entries: [], done: true })).toBeNull()
  })
})

describe('access', () => {
  it('reads people with their grant items', () => {
    const users = parseUsers(RAW_USERS)
    expect(users?.[0]).toMatchObject({
      isAdmin: true,
      grants: [],
      breakGlass: true,
    })
    expect(users?.[1]?.grants).toEqual([
      { kind: 'device', deviceId: 7 },
      { kind: 'feature', featureId: 'net-tools.use', effect: 'grant' },
    ])
  })
  it('grants holding an item this app does not know are unreadable, not shorter', () => {
    expect(parseUsers(RAW_USERS)?.[2]).toMatchObject({
      grants: null,
      hasPassword: false,
    })
  })
  it('a session reads where it was last used, and carries no credential', () => {
    const sessions = parseSessions(RAW_SESSIONS)
    expect(sessions?.[0]).toEqual({
      id: 's-old',
      userId: 'u-viewer',
      method: 'password',
      createdAt: 1_000,
      lastUsedAt: 2_000,
      expiresAt: 9_000,
      client: 'Phone',
      ip: '10.0.0.7',
      current: false,
    })
    expect(sessions?.[1]).toMatchObject({
      client: 'This tablet',
      ip: null,
      current: true,
    })
  })
  it('the catalog says what a viewer holds by default', () => {
    const catalog = parseFeatureCatalog(RAW_CATALOG)
    expect(catalog?.map((e) => [e.id, e.kind, e.viewerDefault])).toEqual([
      ['net-tools', 'app-root', false],
      ['net-tools.use', 'feature', false],
      ['net-tools.scan', 'feature', true],
    ])
  })
  it('role overrides are the viewer role’s, and an unknown effect is malformed', () => {
    expect(parseRoleOverrides(RAW_ROLE_OVERRIDES)).toEqual({
      'net-tools.scan': 'revoke',
    })
    expect(parseRoleOverrides({ viewer: { a: 'maybe' } })).toBeNull()
  })
})
