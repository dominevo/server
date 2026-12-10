import { describe, expect, it } from 'vitest'
import { PENDING_TRUST_TTL_MS } from '../hosts/trust-ledger.js'
import { hostInput, hubFixture, keyOf } from './hub-fixture.js'

async function hostOn(fx: ReturnType<typeof hubFixture>, reachNodeId = 'hub') {
  return fx.hosts.createHost(
    hostInput({
      label: 'Office NAS',
      address: 'nas.example.com',
      reachNodeId,
    }),
  )
}

describe('SSH host-key trust (trust on first use, with a confirm)', () => {
  it('a first check pins NOTHING: it presents the key and waits for the confirm', async () => {
    const fx = hubFixture()
    const host = await hostOn(fx)
    expect(await fx.hosts.checkHostKey({ hostId: host.id })).toEqual({
      state: 'unknown',
      presented: keyOf('a'),
    })
    expect(await fx.hosts.listKnownHosts({})).toEqual([])
  })

  it('the confirm pins exactly the key that was presented', async () => {
    const fx = hubFixture()
    const host = await hostOn(fx)
    await fx.hosts.checkHostKey({ hostId: host.id })
    const trusted = await fx.hosts.trustHostKey({
      hostId: host.id,
      sha256: keyOf('a').sha256,
    })
    expect(trusted).toMatchObject({
      kind: 'pinned',
      pinned: {
        hostId: host.id,
        address: 'nas.example.com',
        port: 22,
        hostKey: keyOf('a'),
      },
    })
    expect(await fx.hosts.checkHostKey({ hostId: host.id })).toMatchObject({
      state: 'pinned',
    })
  })

  it('refuses to pin a fingerprint the host never presented', async () => {
    const fx = hubFixture()
    const host = await hostOn(fx)
    // No check yet: nothing was presented.
    expect(
      await fx.hosts.trustHostKey({
        hostId: host.id,
        sha256: keyOf('a').sha256,
      }),
    ).toEqual({
      kind: 'refused',
      reason: 'not-presented',
    })
    await fx.hosts.checkHostKey({ hostId: host.id })
    expect(
      await fx.hosts.trustHostKey({
        hostId: host.id,
        sha256: keyOf('z').sha256,
      }),
    ).toEqual({
      kind: 'refused',
      reason: 'not-presented',
    })
    expect(await fx.hosts.listKnownHosts({})).toEqual([])
  })

  it('a presented key that waited too long must be checked again', async () => {
    const fx = hubFixture()
    const host = await hostOn(fx)
    await fx.hosts.checkHostKey({ hostId: host.id })
    fx.advance(PENDING_TRUST_TTL_MS + 1)
    expect(
      await fx.hosts.trustHostKey({
        hostId: host.id,
        sha256: keyOf('a').sha256,
      }),
    ).toEqual({
      kind: 'refused',
      reason: 'not-presented',
    })
  })

  it('a changed key is a hard stop: it cannot be trusted over the pin', async () => {
    const fx = hubFixture()
    const host = await hostOn(fx)
    await fx.hosts.checkHostKey({ hostId: host.id })
    await fx.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })

    fx.presenting.key = keyOf('b')
    expect(await fx.hosts.checkHostKey({ hostId: host.id })).toMatchObject({
      state: 'changed',
      pinned: { hostKey: keyOf('a') },
      presented: keyOf('b'),
    })
    // There is no "connect anyway": confirming the new key is refused while the pin stands.
    expect(
      await fx.hosts.trustHostKey({
        hostId: host.id,
        sha256: keyOf('b').sha256,
      }),
    ).toEqual({
      kind: 'refused',
      reason: 'already-pinned',
    })
    expect(await fx.hosts.listKnownHosts({})).toMatchObject([{ hostKey: keyOf('a') }])
  })

  it('after an admin forgets the pin, the next check starts over and pins the new key', async () => {
    const fx = hubFixture()
    const host = await hostOn(fx)
    await fx.hosts.checkHostKey({ hostId: host.id })
    await fx.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })
    fx.presenting.key = keyOf('b')

    expect(await fx.hosts.forgetHostKey({ hostId: host.id })).toEqual({
      forgotten: true,
    })
    // Forgetting pins nothing by itself.
    expect(await fx.hosts.listKnownHosts({})).toEqual([])
    expect(await fx.hosts.checkHostKey({ hostId: host.id })).toMatchObject({
      state: 'unknown',
    })
    expect(
      await fx.hosts.trustHostKey({
        hostId: host.id,
        sha256: keyOf('b').sha256,
      }),
    ).toMatchObject({ kind: 'pinned', pinned: { hostKey: keyOf('b') } })
  })

  it('the key is asked from the host reach node', async () => {
    const fx = hubFixture()
    const host = await hostOn(fx, 'node-02')
    await fx.hosts.checkHostKey({ hostId: host.id })
    expect(fx.calls).toEqual([{ op: 'scan', nodeId: 'node-02', port: 22 }])
  })

  it('pointing the host at another address drops its pin; a label edit keeps it', async () => {
    const fx = hubFixture()
    const host = await hostOn(fx)
    await fx.hosts.checkHostKey({ hostId: host.id })
    await fx.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })

    await fx.hosts.updateHost({
      hostId: host.id,
      host: hostInput({ label: 'Renamed', address: 'nas.example.com' }),
    })
    expect(await fx.hosts.listKnownHosts({})).toHaveLength(1)

    await fx.hosts.updateHost({
      hostId: host.id,
      host: hostInput({ label: 'Renamed', address: '192.0.2.14' }),
    })
    expect(await fx.hosts.listKnownHosts({})).toEqual([])
  })

  it('removing a host removes its pin', async () => {
    const fx = hubFixture()
    const host = await hostOn(fx)
    await fx.hosts.checkHostKey({ hostId: host.id })
    await fx.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })
    expect(await fx.hosts.removeHost({ hostId: host.id })).toEqual({
      removed: true,
    })
    expect(await fx.hosts.listKnownHosts({})).toEqual([])
  })
})
