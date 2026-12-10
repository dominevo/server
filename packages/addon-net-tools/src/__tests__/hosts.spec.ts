import { describe, expect, it } from 'vitest'
import { hostInput, hubFixture, shareInput } from './hub-fixture.js'

const KEYCHAIN_MARKER = {
  $secret: 'secret://net-tools/addon/identities[i1].password',
  v: 1,
}

describe('net-hosts registry', () => {
  it('creates a host with the v1 settings defaulted and nothing linked on its own', async () => {
    const fx = hubFixture()
    const host = await fx.hosts.createHost(
      hostInput({
        label: 'Office NAS',
        address: 'nas.example.com',
      }),
    )
    expect(host).toMatchObject({
      label: 'Office NAS',
      address: 'nas.example.com',
      system: 'other',
      reachNodeId: 'hub',
      identityId: null,
      managedIntegrationId: null,
      shares: [],
      terminal: {
        ssh: true,
        mosh: false,
        telnet: false,
        port: 22,
        backspaceAsCtrlH: false,
      },
    })
    expect(await fx.hosts.getHost({ hostId: host.id })).toEqual(host)
  })

  it('an update keeps the shares, the id and the creation time, and stores the picked link', async () => {
    const fx = hubFixture()
    const host = await fx.hosts.createHost(
      hostInput({
        label: 'Office NAS',
        address: 'nas.example.com',
      }),
    )
    const share = await fx.hosts.addShare({
      hostId: host.id,
      share: shareInput({ kind: 'sftp', name: 'home' }),
    })
    fx.advance(500)
    const updated = await fx.hosts.updateHost({
      hostId: host.id,
      host: hostInput({
        label: 'NAS',
        address: 'nas.example.com',
        tags: ['storage'],
        reachNodeId: 'node-02',
        managedIntegrationId: 'integration-7',
      }),
    })
    expect(updated).toMatchObject({
      id: host.id,
      label: 'NAS',
      tags: ['storage'],
      reachNodeId: 'node-02',
      managedIntegrationId: 'integration-7',
      createdAt: host.createdAt,
      updatedAt: host.createdAt + 500,
      shares: [share],
    })
    expect(await fx.hosts.updateHost({ hostId: 'nope', host: hostInput(host) })).toBeNull()
  })

  it('"check what it offers" probes from the chosen node and maps ports to services', async () => {
    const fx = hubFixture()
    const { offers } = await fx.hosts.checkOffers({
      address: '192.0.2.14',
      reachNodeId: 'node-02',
    })
    expect(fx.calls).toEqual([{ op: 'probe', nodeId: 'node-02' }])
    expect(offers.map((o) => [o.service, o.probe.open])).toEqual([
      ['ssh', true],
      ['sftp', true],
      ['smb', true],
      ['nfs', false],
      ['webdav', false],
      ['ftp', false],
    ])
    // A port that did not answer has no latency — never 0.
    expect(offers.find((o) => o.service === 'nfs')?.probe.latencyMs).toBeNull()
  })

  it('an identity view never carries a secret, and an edit keeps the stored one', async () => {
    const fx = hubFixture()
    const saved = await fx.hosts.saveIdentity({
      label: 'nas-admin',
      username: 'admin',
      method: 'password',
      password: 'fixture-secret-1',
    })
    expect(saved).toEqual({
      id: saved.id,
      label: 'nas-admin',
      username: 'admin',
      method: 'password',
      hasPassword: true,
      hasPrivateKey: false,
      hasPassphrase: false,
    })
    expect(JSON.stringify(await fx.hosts.listIdentities({}))).not.toContain('fixture-secret-1')

    // Renaming without retyping the secret must not clear it.
    await fx.hosts.saveIdentity({
      id: saved.id,
      label: 'renamed',
      username: 'admin',
      method: 'password',
    })
    expect(await fx.identitiesCell.get()).toEqual([
      {
        id: saved.id,
        label: 'renamed',
        username: 'admin',
        method: 'password',
        password: 'fixture-secret-1',
      },
    ])
  })

  it('an identity a host or a share still uses cannot be removed', async () => {
    const fx = hubFixture()
    const identity = await fx.hosts.saveIdentity({
      label: 'a',
      username: 'admin',
      method: 'password',
      password: 'fixture-secret-2',
    })
    const other = await fx.hosts.saveIdentity({
      label: 'b',
      username: 'backup',
      method: 'password',
      password: 'fixture-secret-3',
    })
    const host = await fx.hosts.createHost(
      hostInput({
        label: 'h',
        address: '192.0.2.20',
        identityId: identity.id,
      }),
    )
    await fx.hosts.addShare({
      hostId: host.id,
      share: shareInput({ kind: 'sftp', name: 'backup', identityId: other.id }),
    })
    expect(await fx.hosts.removeIdentity({ identityId: identity.id })).toEqual({
      kind: 'in-use',
      hostIds: [host.id],
    })
    expect(await fx.hosts.removeIdentity({ identityId: other.id })).toEqual({
      kind: 'in-use',
      hostIds: [host.id],
    })
    await fx.hosts.removeHost({ hostId: host.id })
    expect(await fx.hosts.removeIdentity({ identityId: identity.id })).toEqual({
      kind: 'removed',
    })
    expect(await fx.hosts.removeIdentity({ identityId: identity.id })).toEqual({
      kind: 'not-found',
    })
  })

  it('a secret the keychain cannot serve reads as stored, and survives an edit as its marker', async () => {
    const fx = hubFixture([
      {
        id: 'i1',
        label: 'locked',
        username: 'admin',
        method: 'password',
        password: KEYCHAIN_MARKER,
      },
    ])
    expect(await fx.hosts.listIdentities({})).toMatchObject([{ id: 'i1', hasPassword: true }])
    await fx.hosts.saveIdentity({
      id: 'i1',
      label: 'still locked',
      username: 'admin',
      method: 'password',
    })
    expect((await fx.identitiesCell.get())[0]?.password).toEqual(KEYCHAIN_MARKER)
  })
})
