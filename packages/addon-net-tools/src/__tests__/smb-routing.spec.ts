import { describe, expect, it } from 'vitest'
import type { NetShareBackend } from '@dominevo/types'
import { hostInput, hubFixture, shareInput } from './hub-fixture.js'

const SFTP: NetShareBackend = { protocol: 'sftp', client: 'builtin', state: 'ready', detail: '' }
const smb = (state: NetShareBackend['state'], detail = ''): NetShareBackend => ({
  protocol: 'smb',
  client: 'python',
  state,
  detail,
})

/** A host on `node-02` with a password sign-in and one SMB share. No host key is ever pinned. */
async function smbHost(fx: ReturnType<typeof hubFixture>, settings: Record<string, string> = {}) {
  const identity = await fx.hosts.saveIdentity({
    label: 'nas-admin',
    username: 'EXAMPLE\\alice',
    method: 'password',
    password: 'fixture-smb-secret',
  })
  const host = await fx.hosts.createHost(
    hostInput({
      label: 'Office NAS',
      address: 'nas.example.com',
      reachNodeId: 'node-02',
      identityId: identity.id,
    }),
  )
  const share = await fx.hosts.addShare({
    hostId: host.id,
    share: shareInput({ protocol: 'smb', name: 'media', startPath: '/photos', ...settings }),
  })
  if (share === null) throw new Error('share not added')
  fx.calls.length = 0
  return { host, share }
}

describe('an smb share is routed to the node that serves it', () => {
  it('sends the smb arm: port 445, the share name, the sign-in and the settings, with no host key read', async () => {
    const fx = hubFixture()
    fx.setBackendsOf('node-02', [SFTP, smb('ready')])
    const { host, share } = await smbHost(fx)
    const result = await fx.files.list({ hostId: host.id, shareId: share.id, path: '' })
    expect(result).toMatchObject({ kind: 'listed' })
    expect(fx.calls).toHaveLength(1)
    expect(fx.calls[0]).toMatchObject({
      op: 'list',
      nodeId: 'node-02',
      protocol: 'smb',
      path: '/photos',
      target: { address: 'nas.example.com', port: 445, share: 'media' },
      signIn: { username: 'EXAMPLE\\alice', password: 'fixture-smb-secret' },
      smb: { signing: 'required', encryption: 'if-offered', minDialect: 'SMB2' },
    })
  })

  it('never reads or needs a pinned host key for smb (an sftp share on the same host still does)', async () => {
    const fx = hubFixture()
    fx.setBackendsOf('node-02', [SFTP, smb('ready')])
    const { host, share } = await smbHost(fx)
    const target = fx.calls[0]?.target
    expect(target).toBeUndefined()
    const listed = await fx.files.list({ hostId: host.id, shareId: share.id, path: '' })
    expect(listed).not.toMatchObject({ reason: 'host-key-unknown' })
  })

  it('carries each non-default smb setting to the node', async () => {
    const fx = hubFixture()
    fx.setBackendsOf('node-02', [SFTP, smb('ready')])
    const { host, share } = await smbHost(fx, {
      smbSigning: 'if-offered',
      smbEncryption: 'required',
      smbMinDialect: 'SMB3',
    })
    await fx.files.list({ hostId: host.id, shareId: share.id, path: '' })
    expect(fx.calls[0]).toMatchObject({
      smb: { signing: 'if-offered', encryption: 'required', minDialect: 'SMB3' },
    })
  })

  it('a node that is still preparing the client is refused by name, nothing is sent to a backend', async () => {
    const fx = hubFixture()
    fx.setBackendsOf('node-02', [SFTP, smb('preparing', 'installing the SMB client')])
    const { host, share } = await smbHost(fx)
    const result = await fx.files.list({ hostId: host.id, shareId: share.id, path: '' })
    expect(result).toMatchObject({ kind: 'refused', reason: 'kind-not-supported' })
    expect(JSON.stringify(result)).toContain('node-02')
  })
})

describe('what a person may browse is judged per node', () => {
  it('names why an smb share is not browsable on a node that cannot serve it, and offers it on one that can', async () => {
    const fx = hubFixture()
    fx.setBackendsOf('node-02', [SFTP, smb('unavailable', 'no embedded Python exists')])
    const { host } = await smbHost(fx)
    const shares = async () => {
      const hosts = await fx.files.listBrowsable({})
      return hosts.find((h) => h.hostId === host.id)?.shares ?? []
    }
    const blocked = await shares()
    expect(blocked[0]).toMatchObject({ browsable: false })
    expect(blocked[0]?.unbrowsableReason).toContain('no embedded Python exists')
    fx.setBackendsOf('node-02', [SFTP, smb('ready')])
    expect((await shares())[0]).toMatchObject({ browsable: true, unbrowsableReason: null })
  })

  it('a node that does not answer is not judged: the share is not called unbrowsable', async () => {
    const fx = hubFixture()
    fx.setBackendsOf('node-02', 'unreachable')
    const { host } = await smbHost(fx)
    const hosts = await fx.files.listBrowsable({})
    expect(hosts.find((h) => h.hostId === host.id)?.shares[0]?.unbrowsableReason).toBeNull()
  })

  it('listProtocols for a silent node answers unknown, as listReachNodes does', async () => {
    const fx = hubFixture()
    fx.setBackendsOf('node-02', 'unreachable')
    expect(await fx.files.listProtocols({ reachNodeId: 'node-02' })).toEqual({
      known: false,
      protocols: [],
    })
  })

  it('listProtocols for a node lists what that node has ready, not what the hub serves', async () => {
    const fx = hubFixture()
    fx.setBackendsOf('node-02', [SFTP, smb('ready')])
    fx.setBackendsOf('node-03', [SFTP, smb('preparing')])
    expect(await fx.files.listProtocols({ reachNodeId: 'node-02' })).toEqual({
      known: true,
      protocols: ['smb', 'sftp'],
    })
    expect(await fx.files.listProtocols({ reachNodeId: 'node-03' })).toEqual({
      known: true,
      protocols: ['sftp'],
    })
  })
})
