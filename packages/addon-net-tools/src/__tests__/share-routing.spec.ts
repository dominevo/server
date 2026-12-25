import { describe, expect, it } from 'vitest'
import { createReachProvider } from '../reach/reach-provider.js'
import { backendOrRefusal, createShareBackendRegistry } from '../reach/share-backend.js'
import { silentLogger } from './hub-fixture.js'
import { memoryShare } from './memory-share-backend.js'

const sftpRoute = {
  protocol: 'sftp' as const,
  connection: {
    target: { address: '127.0.0.1', port: 22, pinnedSha256: `SHA256:${'A'.repeat(43)}` },
    signIn: { username: 'u', password: 'p' },
  },
}

describe('share routing by protocol', () => {
  it('names a protocol no backend serves, for an unknown word and for a known one without a backend', () => {
    const registry = createShareBackendRegistry([])
    expect(backendOrRefusal(registry, 'gopher')).toEqual({
      kind: 'refused',
      reason: 'kind-not-supported',
      detail: expect.stringContaining('"gopher"'),
    })
    expect(backendOrRefusal(registry, 'smb')).toMatchObject({
      kind: 'refused',
      reason: 'kind-not-supported',
      detail: expect.stringContaining('"smb"'),
    })
  })

  it('answers every share method with the typed refusal when the node serves no backend for the route', async () => {
    const reach = createReachProvider({
      logger: silentLogger(),
      peerBytes: undefined,
      backends: createShareBackendRegistry([]),
    })
    const refused = { kind: 'refused', reason: 'kind-not-supported' }
    expect(await reach.shareList({ route: sftpRoute, path: '/' })).toMatchObject(refused)
    expect(await reach.shareStat({ route: sftpRoute, path: '/a' })).toMatchObject(refused)
    expect(await reach.shareMkdir({ route: sftpRoute, path: '/a' })).toMatchObject(refused)
    expect(await reach.shareRename({ route: sftpRoute, from: '/a', to: '/b' })).toMatchObject(
      refused,
    )
    expect(
      await reach.shareRemove({ route: sftpRoute, path: '/a', recursive: true }),
    ).toMatchObject(refused)
    expect(await reach.shareProbe({ route: sftpRoute })).toMatchObject(refused)
    expect(
      await reach.shareOfferRead({
        hostId: 'h',
        route: sftpRoute,
        path: '/a',
        range: null,
        onlyIfStamp: null,
        transport: 'node-stream',
      }),
    ).toMatchObject(refused)
    expect(
      await reach.shareOfferSaveStream({
        hostId: 'h',
        route: sftpRoute,
        path: '/a',
        guard: { mode: 'create' },
        content: { bytes: 0, sha256: '0'.repeat(64) },
      }),
    ).toMatchObject(refused)
    expect(await reach.sftpList({ ...sftpRoute.connection, path: '/' })).toMatchObject({
      ...refused,
      detail: expect.stringContaining('"sftp"'),
    })
  })

  it('routes to the backend the registry holds for the protocol', async () => {
    const share = memoryShare({ '/a.txt': Buffer.from('x') })
    const reach = createReachProvider({
      logger: silentLogger(),
      peerBytes: undefined,
      backends: createShareBackendRegistry([share.backend]),
    })
    expect(await reach.shareStat({ route: sftpRoute, path: '/a.txt' })).toEqual({
      kind: 'file',
      name: 'a.txt',
      size: 1,
      modifiedAt: 1700000000000,
      writable: 'unknown',
    })
  })
})
