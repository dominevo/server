import { describe, expect, it } from 'vitest'
import { checkApiCall, findSecretField } from '../api-call-gate.js'
import { catalogueIndex, parseApiCatalogue } from '../api-catalogue.js'

function method(path: string, kind: string, auth: string): Record<string, unknown> {
  return { path, kind, auth, capability: 'c', description: 'd', input: null }
}

const INDEX = catalogueIndex(
  parseApiCatalogue({
    catalogueVersion: 1,
    detail: 'inputs',
    capabilities: [],
    methods: [
      method('nodes.topology', 'query', 'admin'),
      method('devices.rename', 'mutation', 'admin'),
      method('devices.list', 'query', 'protected'),
      method('events.watch', 'subscription', 'protected'),
      method('keychain.resolve', 'query', 'admin'),
      method('addons.uninstallPackage', 'mutation', 'admin'),
      method('serverManagement.applyServerUpdate', 'mutation', 'admin'),
      method('update.installUpdate', 'mutation', 'admin'),
      method('backup.restore', 'mutation', 'admin'),
      method('userManagement.deleteUser', 'mutation', 'admin'),
      method('pipelineAnalytics.wipeAllAnalytics', 'mutation', 'admin'),
      method('nodes.restartNode', 'mutation', 'admin'),
    ],
  }),
)

describe('findSecretField', () => {
  it('finds a secret-looking key at any depth and names its path', () => {
    expect(findSecretField({ name: 'x', auth: { password: 'p' } })).toBe('auth.password')
    expect(findSecretField({ items: [{ apiKey: 'k' }] })).toBe('items[0].apiKey')
    expect(findSecretField({ accessToken: 't' })).toBe('accessToken')
    expect(findSecretField({ client_secret: 's' })).toBe('client_secret')
  })

  it('lets an input without one through', () => {
    expect(findSecretField({ deviceId: 1, name: 'Front door', enabled: true })).toBeNull()
    expect(findSecretField(null)).toBeNull()
  })
})

describe('checkApiCall', () => {
  it('allows a query at the credential tier and a mutation as a mutation', () => {
    expect(checkApiCall(INDEX, 'nodes.topology', {}, 'admin')).toMatchObject({
      allowed: true,
      method: { kind: 'query' },
    })
    expect(checkApiCall(INDEX, 'devices.rename', { id: 1 }, 'admin')).toMatchObject({
      allowed: true,
      method: { kind: 'mutation' },
    })
  })

  it('refuses a path that is not in the catalogue', () => {
    const d = checkApiCall(INDEX, 'devices.imagined', {}, 'admin')
    expect(d).toMatchObject({ allowed: false })
    expect(JSON.stringify(d)).toContain('api_search')
  })

  it('refuses a subscription', () => {
    expect(checkApiCall(INDEX, 'events.watch', {}, 'admin')).toMatchObject({
      allowed: false,
      reason: expect.stringContaining('subscription'),
    })
  })

  it('refuses an admin method for a credential that is not admin', () => {
    expect(checkApiCall(INDEX, 'nodes.topology', {}, 'protected')).toMatchObject({
      allowed: false,
    })
    expect(checkApiCall(INDEX, 'devices.list', {}, 'protected')).toMatchObject({ allowed: true })
  })

  it('refuses a method that returns secret material', () => {
    expect(checkApiCall(INDEX, 'keychain.resolve', {}, 'admin')).toMatchObject({ allowed: false })
  })

  it('refuses an input that carries a secret field, naming the field and not the value', () => {
    const d = checkApiCall(INDEX, 'devices.rename', { cfg: { password: 'hunter2' } }, 'admin')
    expect(d).toMatchObject({ allowed: false })
    expect(JSON.stringify(d)).toContain('cfg.password')
    expect(JSON.stringify(d)).not.toContain('hunter2')
  })

  it('refuses the destructive denylist, naming the curated tool or saying operator-only', () => {
    const uninstall = checkApiCall(INDEX, 'addons.uninstallPackage', {}, 'admin')
    expect(uninstall).toMatchObject({ allowed: false, owner: 'configure_addon_uninstall' })
    expect(checkApiCall(INDEX, 'serverManagement.applyServerUpdate', {}, 'admin')).toMatchObject({
      allowed: false,
      owner: 'ops_update_apply',
    })
    for (const p of [
      'update.installUpdate',
      'backup.restore',
      'userManagement.deleteUser',
      'pipelineAnalytics.wipeAllAnalytics',
      'nodes.restartNode',
    ]) {
      const d = checkApiCall(INDEX, p, {}, 'admin')
      expect(d, p).toMatchObject({ allowed: false, owner: null })
      expect(JSON.stringify(d), p).toContain('operator')
    }
  })
})
