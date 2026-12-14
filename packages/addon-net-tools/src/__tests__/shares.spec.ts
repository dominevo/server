import { z } from 'zod'
import { describe, expect, it } from 'vitest'
import { StoredHostSchema } from '../hosts/ownership-migration.js'
import { ALICE, BOB, hostInput, hubFixture, shareInput } from './hub-fixture.js'

describe('a share has one protocol field', () => {
  const legacyHost = {
    id: 'h1',
    ownerUserId: 'user-alice',
    label: 'NAS',
    address: 'nas.example.com',
    system: 'nas',
    group: null,
    tags: [],
    reachNodeId: 'hub',
    macAddress: null,
    identityId: null,
    managedIntegrationId: null,
    terminal: {},
    createdAt: 1,
    updatedAt: 2,
    shares: [
      // stored before backends: kind only
      {
        id: 'a',
        kind: 'sftp',
        name: 'home',
        label: 'marker-label',
        startPath: '/marker-path',
        port: 2222,
        identityId: 'marker-identity',
        readOnly: true,
      },
      // a second field existed: the kind is what every read gated on, so the kind wins
      { id: 'b', kind: 'smb', protocol: 'sftp', name: 'media' },
      // already the new shape
      { id: 'c', protocol: 'nfs', name: 'export' },
    ],
  }

  it('reads a stored share into the one field, keeping every other field', () => {
    const [host] = z.array(StoredHostSchema).parse([legacyHost])
    expect(host?.shares).toEqual([
      {
        id: 'a',
        protocol: 'sftp',
        name: 'home',
        label: 'marker-label',
        startPath: '/marker-path',
        port: 2222,
        identityId: 'marker-identity',
        readOnly: true,
        smbSigning: 'required',
        smbEncryption: 'if-offered',
        smbMinDialect: 'SMB2',
      },
      {
        id: 'b',
        protocol: 'smb',
        name: 'media',
        label: null,
        startPath: '',
        port: null,
        identityId: null,
        readOnly: false,
        smbSigning: 'required',
        smbEncryption: 'if-offered',
        smbMinDialect: 'SMB2',
      },
      {
        id: 'c',
        protocol: 'nfs',
        name: 'export',
        label: null,
        startPath: '',
        port: null,
        identityId: null,
        readOnly: false,
        smbSigning: 'required',
        smbEncryption: 'if-offered',
        smbMinDialect: 'SMB2',
      },
    ])
    expect(JSON.stringify(host?.shares)).not.toContain('"kind"')
  })
})

describe('net-hosts.updateShare', () => {
  async function withShare() {
    const fx = hubFixture()
    const alice = fx.as(ALICE)
    const mine = await alice.hosts.saveIdentity({
      label: 'mine',
      username: 'root',
      method: 'password',
      password: 'fixture-secret-1',
    })
    const host = await alice.hosts.createHost(hostInput({ label: 'NAS', address: '192.0.2.5' }))
    const share = await alice.hosts.addShare({
      hostId: host.id,
      share: shareInput({ protocol: 'sftp', name: 'home' }),
    })
    const other = await alice.hosts.addShare({
      hostId: host.id,
      share: shareInput({ protocol: 'sftp', name: 'other', label: 'untouched' }),
    })
    return { fx, alice, host, mine, share: share!, other: other! }
  }

  it('replaces the fields of one share, keeps its id, leaves the others alone', async () => {
    const { fx, alice, host, mine, share, other } = await withShare()
    fx.advance(10)
    const updated = await alice.hosts.updateShare({
      hostId: host.id,
      shareId: share.id,
      share: shareInput({
        protocol: 'sftp',
        name: 'renamed',
        label: 'Docs',
        startPath: '/volume1',
        port: 2200,
        identityId: mine.id,
        readOnly: true,
      }),
    })
    expect(updated).toEqual({
      id: share.id,
      protocol: 'sftp',
      name: 'renamed',
      label: 'Docs',
      startPath: '/volume1',
      port: 2200,
      identityId: mine.id,
      readOnly: true,
      smbSigning: 'required',
      smbEncryption: 'if-offered',
      smbMinDialect: 'SMB2',
    })
    const stored = await alice.hosts.getHost({ hostId: host.id })
    expect(stored?.shares).toEqual([updated, other])
    expect(stored?.updatedAt).toBeGreaterThan(host.updatedAt)
  })

  it("refuses another person's sign-in, as addShare does", async () => {
    const { fx, alice, host, share } = await withShare()
    const bobsSignIn = await fx.as(BOB).hosts.saveIdentity({
      label: 'bob',
      username: 'bob',
      method: 'password',
      password: 'fixture-secret-2',
    })
    await expect(
      alice.hosts.updateShare({
        hostId: host.id,
        shareId: share.id,
        share: shareInput({ protocol: 'sftp', name: 'x', identityId: bobsSignIn.id }),
      }),
    ).rejects.toThrow()
    expect((await alice.hosts.getHost({ hostId: host.id }))?.shares[0]?.name).toBe('home')
  })

  it("answers null for a share or a host that is not the caller's", async () => {
    const { fx, alice, host, share } = await withShare()
    const input = shareInput({ protocol: 'sftp', name: 'x' })
    expect(
      await alice.hosts.updateShare({ hostId: host.id, shareId: 'nope', share: input }),
    ).toBeNull()
    expect(
      await fx.as(BOB).hosts.updateShare({ hostId: host.id, shareId: share.id, share: input }),
    ).toBeNull()
    expect((await alice.hosts.getHost({ hostId: host.id }))?.shares[0]?.name).toBe('home')
  })
})
