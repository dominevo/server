import { describe, expect, it } from 'vitest'
import { METHOD_ACCESS_MAP, systemCapability } from '@dominevo/types'
import { buildSystemProvider } from '../cap-providers.js'
import { readHubServerVersion } from '../../../core/moleculer/hub-server-version.js'

/** `system.info` carries the running @dominevo/server version (the one source `$hub.registerNode` uses). */

const MANIFEST = {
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

describe('system.info serverVersion', () => {
  it('is the running @dominevo/server package version', async () => {
    const registry = {
      getSingleton: () => null,
      getCollectionEntries: () => [],
    }
    const provider = buildSystemProvider(
      { getManifest: () => MANIFEST } as never,
      registry as never,
    )
    const info = await provider.info(undefined)
    const expected = readHubServerVersion()
    expect(expected).toMatch(/^\d+\.\d+\.\d+/)
    expect(info.serverVersion).toBe(expected)
  })

  it('getVersion answers the same version and is a baseline method', async () => {
    const registry = {
      getSingleton: () => null,
      getCollectionEntries: () => [],
    }
    const provider = buildSystemProvider(
      { getManifest: () => MANIFEST } as never,
      registry as never,
    )
    expect(await provider.getVersion(undefined)).toEqual({
      serverVersion: readHubServerVersion(),
    })
    expect(systemCapability.methods.getVersion.role).toBe('baseline')
    expect(systemCapability.methods.info.role).toBeUndefined()
    expect(METHOD_ACCESS_MAP['system.getVersion']?.role).toBe('baseline')
    expect(METHOD_ACCESS_MAP['system.info']?.role).toBe('admin')
  })
})
