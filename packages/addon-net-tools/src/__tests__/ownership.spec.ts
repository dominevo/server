import type { IncomingMessage } from 'node:http'
import { CALLER_IS_ADMIN_HEADER, CALLER_USER_ID_HEADER, type IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  chooseMigrationOwner,
  claimUnownedRecords,
  countUnowned,
  type MigrationUser,
  ownedView,
  type StoredHost,
  type StoredKnownHost,
} from '../hosts/ownership-migration.js'
import type { StoredIdentity } from '../hosts/identity-vault.js'
import { callerOf } from '../hub/caller.js'
import { memoryCell } from '../state-cell.js'
import { ADMIN, ALICE, BOB, hostInput, hubFixture, keyOf, shareInput } from './hub-fixture.js'

const user = (id: string, over: Partial<MigrationUser> = {}): MigrationUser => ({
  id,
  isAdmin: true,
  breakGlass: false,
  disabled: false,
  createdAt: 100,
  ...over,
})

describe('chooseMigrationOwner', () => {
  it('prefers the break-glass admin, then the earliest-created enabled admin, then the lower id', () => {
    expect(
      chooseMigrationOwner([
        user('early', { createdAt: 1 }),
        user('glass', { breakGlass: true, createdAt: 50 }),
      ]),
    ).toBe('glass')
    expect(chooseMigrationOwner([user('b', { createdAt: 7 }), user('a', { createdAt: 9 })])).toBe(
      'b',
    )
    expect(chooseMigrationOwner([user('z', { createdAt: 7 }), user('m', { createdAt: 7 })])).toBe(
      'm',
    )
  })

  it('never picks a person, a disabled admin, or anybody when no admin is enabled', () => {
    expect(
      chooseMigrationOwner([
        user('person', { isAdmin: false, createdAt: 1 }),
        user('off', { disabled: true, createdAt: 2 }),
      ]),
    ).toBeNull()
    expect(chooseMigrationOwner([])).toBeNull()
  })

  it('answers the same whatever order the users arrive in', () => {
    const users = [user('c', { createdAt: 3 }), user('a', { createdAt: 3 }), user('b')]
    expect(chooseMigrationOwner(users)).toBe(chooseMigrationOwner([...users].reverse()))
  })
})

/** Rows as they were stored before ownership: no `ownerUserId`, and a marker in a field the migration must not touch. */
async function legacyCells() {
  const fx = hubFixture()
  const host = await fx.hosts.createHost(
    hostInput({ label: 'Legacy NAS', address: 'nas.example.com', tags: ['legacy-marker'] }),
  )
  const { ownerUserId: _h, ...legacyHost } = host
  const pinned: StoredKnownHost = {
    hostId: host.id,
    address: 'nas.example.com',
    port: 22,
    hostKey: keyOf('m'),
    pinnedAt: 4242,
  }
  const identity: StoredIdentity = {
    id: 'legacy-identity',
    label: 'legacy-marker-identity',
    username: 'root',
    method: 'password',
  }
  return {
    hosts: memoryCell<readonly StoredHost[]>([legacyHost]),
    knownHosts: memoryCell<readonly StoredKnownHost[]>([pinned]),
    identities: memoryCell<readonly StoredIdentity[]>([identity]),
  }
}

function recordingLogger() {
  const lines: { msg: string; meta: unknown }[] = []
  const logger: IScopedLogger = {
    debug: () => {},
    info: (msg, o) => void lines.push({ msg, meta: o?.meta }),
    warn: () => {},
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

describe('the ownership migration', () => {
  it('hides a record with no owner from everyone until it is claimed', async () => {
    const cells = await legacyCells()
    expect(await ownedView(cells.hosts).get()).toEqual([])
    expect(await ownedView(cells.knownHosts).get()).toEqual([])
    expect(await ownedView(cells.identities).get()).toEqual([])
    expect(await countUnowned(cells)).toBe(3)
  })

  it('keeps an unowned row untouched when somebody else writes through the view', async () => {
    const cells = await legacyCells()
    const [legacy] = await cells.hosts.get()
    if (legacy === undefined) throw new Error('no legacy host')
    await ownedView(cells.hosts).update((prev) => [
      ...prev,
      { ...legacy, id: 'new', ownerUserId: ALICE.userId },
    ])
    const stored = await cells.hosts.get()
    expect(stored.map((h) => h.id).toSorted()).toContain('new')
    expect(stored.filter((h) => h.ownerUserId === undefined)).toHaveLength(1)
  })

  it('gives every legacy record to the chosen admin, keeps the marked fields, and logs once with counts', async () => {
    const cells = await legacyCells()
    const { logger, lines } = recordingLogger()
    const counts = await claimUnownedRecords(cells, 'the-admin', logger)
    expect(counts).toEqual({ hosts: 1, knownHosts: 1, identities: 1 })
    expect((await cells.hosts.get())[0]).toMatchObject({
      ownerUserId: 'the-admin',
      tags: ['legacy-marker'],
    })
    expect((await cells.knownHosts.get())[0]).toMatchObject({
      ownerUserId: 'the-admin',
      pinnedAt: 4242,
    })
    expect((await cells.identities.get())[0]).toMatchObject({
      ownerUserId: 'the-admin',
      label: 'legacy-marker-identity',
    })
    expect(lines).toEqual([
      {
        msg: 'net-tools: records created before ownership now belong to the administrator',
        meta: { ownerUserId: 'the-admin', hosts: 1, knownHosts: 1, identities: 1 },
      },
    ])
    // The claimed rows are now the admin's, and nobody else's.
    expect(await ownedView(cells.hosts).get()).toHaveLength(1)
  })

  it('is idempotent: a second run claims nothing, changes nothing and logs nothing', async () => {
    const cells = await legacyCells()
    await claimUnownedRecords(cells, 'the-admin', recordingLogger().logger)
    const before = JSON.stringify(await cells.hosts.get())
    const second = recordingLogger()
    expect(await claimUnownedRecords(cells, 'someone-else', second.logger)).toEqual({
      hosts: 0,
      knownHosts: 0,
      identities: 0,
    })
    expect(second.lines).toEqual([])
    expect(JSON.stringify(await cells.hosts.get())).toBe(before)
  })
})

describe('records are private to the person who made them', () => {
  async function twoPeople() {
    const fx = hubFixture()
    const alice = fx.as(ALICE)
    const identity = await alice.hosts.saveIdentity({
      label: 'alice key',
      username: 'alice',
      method: 'password',
      password: 'alice-secret',
    })
    const host = await alice.hosts.createHost(
      hostInput({ label: 'Alice NAS', address: 'a.example.com', identityId: identity.id }),
    )
    await alice.hosts.checkHostKey({ hostId: host.id })
    await alice.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })
    return { fx, alice, bob: fx.as(BOB), admin: fx.as(ADMIN), identity, host }
  }

  it('lists, reads and pins only your own, the administrator included', async () => {
    const { alice, bob, admin, host, identity } = await twoPeople()
    expect(await alice.hosts.listHosts()).toHaveLength(1)
    for (const other of [bob, admin]) {
      expect(await other.hosts.listHosts()).toEqual([])
      expect(await other.hosts.getHost({ hostId: host.id })).toBeNull()
      expect(await other.hosts.listIdentities()).toEqual([])
      expect(await other.hosts.listKnownHosts()).toEqual([])
      expect(await other.files.listBrowsable()).toEqual([])
    }
    expect(await alice.hosts.listIdentities()).toMatchObject([{ id: identity.id }])
    expect(await alice.hosts.listKnownHosts()).toHaveLength(1)
  })

  it('lets nobody change or remove what is not theirs', async () => {
    const { alice, bob, admin, host, identity } = await twoPeople()
    for (const other of [bob, admin]) {
      expect(
        await other.hosts.updateHost({
          hostId: host.id,
          host: hostInput({ label: 'x', address: 'x' }),
        }),
      ).toBeNull()
      expect(await other.hosts.removeHost({ hostId: host.id })).toEqual({ removed: false })
      expect(
        await other.hosts.addShare({
          hostId: host.id,
          share: shareInput({ protocol: 'sftp', name: 's' }),
        }),
      ).toBeNull()
      expect(await other.hosts.removeIdentity({ identityId: identity.id })).toEqual({
        kind: 'not-found',
      })
      expect(await other.hosts.forgetHostKey({ hostId: host.id })).toEqual({ forgotten: false })
    }
    expect(await alice.hosts.getHost({ hostId: host.id })).toMatchObject({ label: 'Alice NAS' })
    expect(await alice.hosts.listIdentities()).toHaveLength(1)
    expect(await alice.hosts.listKnownHosts()).toHaveLength(1)
  })

  it('cannot confirm a key another person was shown, nor test a connection through their sign-in', async () => {
    const fx = hubFixture()
    const alice = fx.as(ALICE)
    const bob = fx.as(BOB)
    const host = await alice.hosts.createHost(hostInput({ label: 'A', address: 'a.example.com' }))
    await alice.hosts.checkHostKey({ hostId: host.id })
    expect(
      await bob.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 }),
    ).toMatchObject({
      kind: 'refused',
    })
    expect(await alice.hosts.listKnownHosts()).toEqual([])
  })

  it("refuses another person's sign-in when a host is created or changed, by name", async () => {
    const { bob, identity } = await twoPeople()
    await expect(
      bob.hosts.createHost(
        hostInput({ label: 'B', address: 'b.example.com', identityId: identity.id }),
      ),
    ).rejects.toThrow('identity-not-found')
    const mine = await bob.hosts.createHost(hostInput({ label: 'B', address: 'b.example.com' }))
    await expect(
      bob.hosts.updateHost({
        hostId: mine.id,
        host: hostInput({ label: 'B', address: 'b.example.com', identityId: identity.id }),
      }),
    ).rejects.toThrow('identity-not-found')
    expect((await bob.hosts.getHost({ hostId: mine.id }))?.identityId).toBeNull()
  })

  it('a stranger who guesses the ids gets the same answer as for a host that does not exist', async () => {
    const { bob, host } = await twoPeople()
    const missing = await bob.hosts.checkHostKey({ hostId: 'no-such-host' })
    expect(await bob.hosts.checkHostKey({ hostId: host.id })).toEqual(missing)
  })
})

describe('callerOf', () => {
  const requestWith = (headers: Record<string, string>): IncomingMessage =>
    Object.assign(Object.create(null), { headers })

  it('reads the user and the admin flag the hub wrote', () => {
    expect(
      callerOf(requestWith({ [CALLER_USER_ID_HEADER]: 'u%201', [CALLER_IS_ADMIN_HEADER]: '1' })),
    ).toEqual({ userId: 'u 1', isAdmin: true })
    expect(callerOf(requestWith({ [CALLER_USER_ID_HEADER]: 'u2' }))).toEqual({
      userId: 'u2',
      isAdmin: false,
    })
  })

  it('is null when the hub wrote nothing, an empty id, or an id that does not decode', () => {
    expect(callerOf(requestWith({}))).toBeNull()
    expect(callerOf(requestWith({ [CALLER_USER_ID_HEADER]: '' }))).toBeNull()
    expect(callerOf(requestWith({ [CALLER_USER_ID_HEADER]: '%E0%A4%A' }))).toBeNull()
  })
})
