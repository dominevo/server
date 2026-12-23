import { netHostsCapability } from '@dominevo/types'
import { withCapInputDefaults } from '@dominevo/types/addon'
import { describe, expect, it } from 'vitest'
import { ALICE, BOB, hostInput, hubFixture, shareInput } from './hub-fixture.js'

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
      share: shareInput({ protocol: 'sftp', name: 'home' }),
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

  it('a machine is no favourite until its owner says so, and the mark belongs to that person alone', async () => {
    const fx = hubFixture()
    const host = await fx.hosts.createHost(hostInput({ label: 'NAS', address: '192.0.2.10' }))
    expect(host.favourite).toBe(false)
    const marked = await fx.hosts.updateHost({
      hostId: host.id,
      host: hostInput({ ...host, favourite: true }),
    })
    expect(marked?.favourite).toBe(true)
    expect((await fx.hosts.listHosts())[0]?.favourite).toBe(true)
    const bob = fx.as(BOB).hosts
    const theirs = await bob.createHost(hostInput({ label: 'NAS', address: '192.0.2.10' }))
    expect(theirs.favourite).toBe(false)
    expect((await bob.listHosts()).map((h) => h.favourite)).toEqual([false])
  })

  it('an edit that says nothing about the favourite keeps it, whichever way the call reaches the hub', async () => {
    const fx = hubFixture()
    const host = await fx.hosts.createHost(hostInput({ label: 'NAS', address: '192.0.2.10' }))
    await fx.hosts.updateHost({ hostId: host.id, host: { ...host, favourite: true } })
    // What a form that does not know the mark sends: the machine, and no `favourite` key at all.
    const form = (label: string) => ({
      hostId: host.id,
      host: { label, address: '192.0.2.10', system: 'linux', terminal: host.terminal },
    })
    const input = netHostsCapability.methods.updateHost.input
    // Through the router: the capability's own schema parses the call.
    const viaRouter = await fx.hosts.updateHost(input.parse(form('Renamed once')))
    expect(viaRouter).toMatchObject({ label: 'Renamed once', favourite: true })
    // From an addon: the generated defaults are laid over the call, and nothing else parses it first.
    const viaApi = await fx.hosts.updateHost(
      input.parse(withCapInputDefaults('net-hosts', 'updateHost', form('Renamed twice'))),
    )
    expect(viaApi).toMatchObject({ label: 'Renamed twice', favourite: true })
    // The owner taking the mark off is still an edit that says so.
    const cleared = await fx.hosts.updateHost(
      input.parse(
        withCapInputDefaults('net-hosts', 'updateHost', {
          ...form('Renamed twice'),
          host: { ...form('Renamed twice').host, favourite: false },
        }),
      ),
    )
    expect(cleared?.favourite).toBe(false)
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
      ownerUserId: ALICE.userId,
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
        ownerUserId: ALICE.userId,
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
      share: shareInput({ protocol: 'sftp', name: 'backup', identityId: other.id }),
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
        ownerUserId: ALICE.userId,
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
