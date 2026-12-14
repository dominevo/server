import { describe, expect, it } from 'vitest'
import type { NetShareBackend, NetShareRoute } from '@dominevo/types'
import { createReachProvider } from '../reach/reach-provider.js'
import { createShareBackendRegistry } from '../reach/share-backend.js'
import { silentLogger } from './hub-fixture.js'

const smbRoute: NetShareRoute = {
  protocol: 'smb',
  connection: {
    target: { address: '192.0.2.10', port: 445, share: 'media' },
    signIn: { username: 'alice', password: 'pw-1' },
    signing: 'required',
    encryption: 'if-offered',
    minDialect: 'SMB2',
  },
}

const adverts = (state: NetShareBackend['state'], detail: string): readonly NetShareBackend[] => [
  { protocol: 'sftp', client: 'builtin', state: 'ready', detail: '' },
  { protocol: 'smb', client: 'python', state, detail },
]

describe('the share backends a node advertises', () => {
  it('answers sftp alone on a node that has no SMB runtime', async () => {
    const provider = createReachProvider({ logger: silentLogger(), peerBytes: undefined })
    expect(await provider.shareBackends({})).toEqual([
      { protocol: 'sftp', client: 'builtin', state: 'ready', detail: '' },
    ])
  })

  it('reports what the runtime says: ready, preparing, unavailable', async () => {
    for (const state of ['ready', 'preparing', 'unavailable'] as const) {
      const provider = createReachProvider({
        logger: silentLogger(),
        peerBytes: undefined,
        backendStates: () => adverts(state, `why-${state}`),
      })
      const answer = await provider.shareBackends({})
      expect(answer.find((a) => a.protocol === 'smb')).toMatchObject({
        state,
        detail: `why-${state}`,
      })
    }
  })

  it('refuses an smb call kind-not-supported, naming the protocol, the node and the cause', async () => {
    const provider = createReachProvider({
      logger: silentLogger(),
      peerBytes: undefined,
      nodeId: 'node-b',
      backends: createShareBackendRegistry(),
      backendStates: () => adverts('unavailable', 'pip could not install the SMB client'),
    })
    const result = await provider.shareProbe({ route: smbRoute })
    expect(result).toMatchObject({ kind: 'refused', reason: 'kind-not-supported' })
    const detail = 'detail' in result ? result.detail : ''
    expect(detail).toContain('smb')
    expect(detail).toContain('node-b')
    expect(detail).toContain('pip could not install the SMB client')
  })

  it('retry asks the runtime to prepare again and answers the new states', async () => {
    let state: NetShareBackend['state'] = 'unavailable'
    const provider = createReachProvider({
      logger: silentLogger(),
      peerBytes: undefined,
      backendStates: () => adverts(state, ''),
      retryBackend: async () => {
        state = 'preparing'
      },
    })
    const answer = await provider.retryShareBackend({ protocol: 'smb' })
    expect(answer.find((a) => a.protocol === 'smb')?.state).toBe('preparing')
  })
})
