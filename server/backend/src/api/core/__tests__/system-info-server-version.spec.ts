import { beforeEach, describe, expect, it, vi } from 'vitest'
import { METHOD_ACCESS_MAP, systemCapability } from '@dominevo/types'
import { FeatureService } from '../../../core/feature/feature.service.js'
import { buildSystemProvider } from '../cap-providers.js'

/** `system.info` and `system.getVersion` carry the hub's server version, read from one place. */

const hubVersion = vi.hoisted(() => ({ value: null as string | null }))
vi.mock('../../../core/moleculer/hub-server-version.js', () => ({
  readHubServerVersion: () => hubVersion.value,
}))

const FEATURES = {
  streaming: true,
  notifications: true,
  objectDetection: true,
  remoteAccess: true,
  agentCluster: true,
  smartHome: true,
  recordings: true,
  backup: true,
  repl: false,
}

function provider() {
  return buildSystemProvider(new FeatureService({ features: FEATURES }), null)
}

describe('system.info / system.getVersion serverVersion', () => {
  beforeEach(() => {
    hubVersion.value = '9.8.7'
  })

  it('info carries the version the hub reads from its package', async () => {
    const info = await provider().info(undefined)
    expect(info.serverVersion).toBe('9.8.7')
  })

  it('getVersion answers the same version', async () => {
    expect(await provider().getVersion(undefined)).toEqual({ serverVersion: '9.8.7' })
  })

  it('an unreadable version is left out, never guessed', async () => {
    hubVersion.value = null
    const info = await provider().info(undefined)
    expect(info).not.toHaveProperty('serverVersion')
    expect(await provider().getVersion(undefined)).toEqual({})
  })

  it('getVersion is baseline while info stays admin', () => {
    expect(systemCapability.methods.getVersion.role).toBe('baseline')
    expect(systemCapability.methods.info.role).toBeUndefined()
    expect(METHOD_ACCESS_MAP['system.getVersion']?.role).toBe('baseline')
    expect(METHOD_ACCESS_MAP['system.info']?.role).toBe('admin')
  })
})
