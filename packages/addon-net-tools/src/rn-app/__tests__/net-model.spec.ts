import { describe, expect, it } from 'vitest'
import {
  buildFileRows,
  buildHostRows,
  draftDropsKey,
  draftOf,
  fileCapabilities,
  hostKeyScreen,
  isDraftDirty,
  isDraftValid,
  isIdentityValid,
  listingState,
  NEW_HOST_DRAFT,
  NEW_IDENTITY_DRAFT,
  offersLine,
  parentOf,
  pinOf,
  portOf,
  reachNodeName,
  reachNodeOptions,
  refusalKey,
  renameTarget,
  sectionsFor,
  shareChoices,
  toCreateBody,
  toIdentityBody,
  favouriteKept,
  toFavouriteBody,
  toUpdateBody,
} from '../net-model.js'
import { HostKeyCheckSchema, IdentitySchema, BrowsableListSchema } from '../net-schemas.js'
import { hostFixture, knownFixture } from './net-fixtures.js'

describe('the app bar', () => {
  it('the app bar holds the general sections only: Hosts, Keys (files live inside a host)', () => {
    expect(sectionsFor().map((s) => s.id)).toEqual(['hosts', 'keys'])
  })
})

describe('host rows', () => {
  it('pins a host only at its SSH port', () => {
    const host = hostFixture()
    expect(pinOf(host, [knownFixture()])).not.toBeNull()
    expect(pinOf(host, [knownFixture({ port: 2222 })])).toBeNull()
    expect(pinOf(host, [knownFixture({ hostId: 'other' })])).toBeNull()
  })
  it('reads a node the directory does not list as its id, never dropped', () => {
    expect(reachNodeName('n9', { nodes: [], complete: false })).toBe('n9')
    expect(
      reachNodeName('n1', {
        nodes: [{ id: 'n1', name: 'Garage', isHub: false, isOnline: true }],
        complete: true,
      }),
    ).toBe('Garage')
  })
  it('states the key and what the host offers', () => {
    const [row] = buildHostRows([hostFixture()], [knownFixture()], undefined)
    expect(row?.keyState).toBe('pinned')
    expect(row?.offers).toBe('ssh · sftp')
    const [bare] = buildHostRows([hostFixture()], [], undefined)
    expect(bare?.keyState).toBe('unconfirmed')
  })
  it('counts repeated share kinds', () => {
    const base = hostFixture()
    const two = hostFixture({ shares: [...base.shares, { ...base.shares[0], id: 's2' }] })
    expect(offersLine(two)).toBe('ssh · sftp ×2')
  })
  it('keeps the stored node in the picker even when the directory lacks it', () => {
    const options = reachNodeOptions(
      { nodes: [{ id: 'n1', name: 'A', isHub: false, isOnline: true }], complete: true },
      'gone',
    )
    expect(options.map((o) => o.value)).toEqual(['hub', 'n1', 'gone'])
  })
})

/** The fields of a body the model built, read without assuming its shape. */
const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null) throw new Error('not an object')
  return Object.fromEntries(Object.entries(value))
}

describe('the host draft and its bodies', () => {
  it('an edit lays the draft over the host and keeps what the app does not edit', () => {
    const host = hostFixture()
    const body = toUpdateBody(host, {
      ...draftOf(host),
      label: ' Gateway ',
      port: '2200',
      group: ' ',
    })
    expect(body.hostId).toBe('h1')
    expect(body.host).toMatchObject({
      label: 'Gateway',
      group: null,
      macAddress: 'aa:bb:cc:dd:ee:ff',
      managedIntegrationId: 'integration-7',
      terminal: {
        port: 2200,
        agentForwarding: true,
        startupSnippet: 'echo hi',
        futureTerminalSetting: 'kept',
      },
    })
  })
  it('an edit keeps the favourite mark, and the mark alone changes nothing else of the machine', () => {
    const host = { ...hostFixture(), favourite: true }
    const edited = toUpdateBody(host, { ...draftOf(host), label: 'Other' })
    expect(edited.host).toMatchObject({ label: 'Other', favourite: true })
    const unmarked = toFavouriteBody(host, false)
    expect(unmarked.hostId).toBe('h1')
    expect(unmarked.host).toEqual({
      ...fieldsOf(toUpdateBody(host, draftOf(host)).host),
      favourite: false,
    })
  })
  it('a mark the hub did not keep is not taken for kept', () => {
    expect(favouriteKept({ favourite: true }, true)).toBe(true)
    expect(favouriteKept({ favourite: false }, false)).toBe(true)
    // A hub that does not know the mark answers the machine without it.
    expect(favouriteKept({ favourite: false }, true)).toBe(false)
    // Not the caller's machine any more: nothing was kept.
    expect(favouriteKept(null, true)).toBe(false)
  })
  it('a create sends the SSH port and the Terminal switch the form asks, no sign-in as null', () => {
    expect(
      toCreateBody({ ...NEW_HOST_DRAFT, label: 'a', address: 'b', port: '2222', ssh: false }),
    ).toMatchObject({ terminal: { ssh: false, port: 2222 } })
  })
  it('a create sends only what the form asks, no sign-in as null', () => {
    const body = toCreateBody({ ...NEW_HOST_DRAFT, label: ' NAS ', address: ' nas.local ' })
    expect(body).toEqual({
      label: 'NAS',
      address: 'nas.local',
      system: 'other',
      reachNodeId: 'hub',
      identityId: null,
      terminal: { ssh: true, port: 22 },
    })
  })
  it('validates label, address and a port from 1 to 65535', () => {
    expect(isDraftValid({ ...NEW_HOST_DRAFT, label: 'a', address: 'b' })).toBe(true)
    expect(isDraftValid({ ...NEW_HOST_DRAFT, label: 'a', address: ' ' })).toBe(false)
    expect(portOf('0')).toBeNull()
    expect(portOf('65536')).toBeNull()
    expect(portOf('22.5')).toBeNull()
    expect(portOf('')).toBeNull()
    expect(portOf('443')).toBe(443)
  })
  it('is dirty only when a field changed, and a changed address or port drops a confirmed key', () => {
    const host = hostFixture()
    const initial = draftOf(host)
    expect(isDraftDirty(initial, draftOf(host))).toBe(false)
    expect(isDraftDirty({ ...initial, tags: 'x' }, initial)).toBe(true)
    expect(draftDropsKey({ ...initial, address: '192.0.2.11' }, host, true)).toBe(true)
    expect(draftDropsKey({ ...initial, port: '23' }, host, true)).toBe(true)
    expect(draftDropsKey({ ...initial, label: 'Renamed' }, host, true)).toBe(false)
    expect(draftDropsKey({ ...initial, address: '192.0.2.11' }, host, false)).toBe(false)
  })
})

describe('host-key screens', () => {
  const key = { keyType: 'ssh-ed25519', sha256: 'SHA256:x' }
  const pinned = knownFixture()
  it('maps each state of a check to its own screen', () => {
    expect(hostKeyScreen(HostKeyCheckSchema.parse({ state: 'unknown', presented: key })).kind).toBe(
      'confirm',
    )
    expect(
      hostKeyScreen(HostKeyCheckSchema.parse({ state: 'changed', pinned, presented: key })).kind,
    ).toBe('changed')
    expect(hostKeyScreen(HostKeyCheckSchema.parse({ state: 'pinned', pinned })).kind).toBe('pinned')
    expect(
      hostKeyScreen(HostKeyCheckSchema.parse({ state: 'unreachable', detail: 'timeout' })),
    ).toEqual({ kind: 'unreachable', detail: 'timeout' })
  })
})

describe('identities', () => {
  const stored = IdentitySchema.parse({
    id: 'i1',
    ownerUserId: 'u1',
    label: 'root',
    username: 'root',
    method: 'password',
    hasPassword: true,
    hasPrivateKey: false,
    hasPassphrase: false,
  })
  it('leaves an empty secret OUT so the vault keeps the stored one', () => {
    const body = toIdentityBody({
      ...NEW_IDENTITY_DRAFT,
      id: 'i1',
      label: 'root',
      username: 'root',
      method: 'password',
      password: '',
    })
    expect(body).toEqual({ id: 'i1', label: 'root', username: 'root', method: 'password' })
    expect('password' in body).toBe(false)
  })
  it('sends a typed secret, and only the one of the chosen method', () => {
    const body = toIdentityBody({
      ...NEW_IDENTITY_DRAFT,
      label: 'k',
      username: 'u',
      method: 'key',
      password: 'stale',
      privateKey: 'KEY',
      passphrase: 'pp',
    })
    expect(body).toEqual({
      label: 'k',
      username: 'u',
      method: 'key',
      privateKey: 'KEY',
      passphrase: 'pp',
    })
  })
  it('a new sign-in needs its secret, an edited one may keep it', () => {
    const draft = { ...NEW_IDENTITY_DRAFT, label: 'a', username: 'b' }
    expect(isIdentityValid(draft, null)).toBe(false)
    expect(isIdentityValid({ ...draft, password: 'x' }, null)).toBe(true)
    expect(isIdentityValid({ ...draft, id: 'i1' }, stored)).toBe(true)
    expect(isIdentityValid({ ...draft, id: 'i1', method: 'key' }, stored)).toBe(false)
  })
})

describe('files', () => {
  const browsable = BrowsableListSchema.parse([
    {
      hostId: 'h1',
      label: 'NAS',
      system: 'nas',
      group: null,
      shares: [
        {
          id: 's1',
          protocol: 'sftp',
          name: 'files',
          label: 'Docs',
          readOnly: false,
          browsable: true,
        },
        { id: 's2', protocol: 'nfs', name: 'x', label: null, readOnly: true, browsable: false },
      ],
    },
  ])
  it('offers only browsable shares, named by label then name', () => {
    expect(shareChoices(browsable)).toEqual([
      {
        hostId: 'h1',
        hostLabel: 'NAS',
        shareId: 's1',
        shareLabel: 'Docs',
        protocol: 'sftp',
        readOnly: false,
      },
    ])
  })
  it('lists folders first, each group by name regardless of case', () => {
    const rows = buildFileRows([
      { name: 'b.txt', kind: 'file', size: 3, modifiedAt: null, permissions: null },
      { name: 'Zeta', kind: 'folder', size: null, modifiedAt: null, permissions: null },
      { name: 'a.txt', kind: 'file', size: null, modifiedAt: 7, permissions: null },
      { name: 'alpha', kind: 'folder', size: null, modifiedAt: null, permissions: null },
    ])
    expect(rows.map((r) => r.name)).toEqual(['alpha', 'Zeta', 'a.txt', 'b.txt'])
    expect(rows.find((r) => r.name === 'a.txt')?.size).toBeNull()
  })
  it('a refusal is a state with its cause, never an empty listing', () => {
    expect(listingState({ kind: 'refused', reason: 'host-key-unknown' })).toEqual({
      kind: 'refused',
      reason: 'host-key-unknown',
      detail: '',
    })
    expect(listingState({ kind: 'listed', path: '', entries: [] })).toEqual({
      kind: 'listed',
      rows: [],
    })
  })
  it('names a known refusal and falls back for an unknown one', () => {
    expect(refusalKey('read-only')).toBe('net.refusal.readOnly')
    expect(refusalKey('something-new')).toBe('net.refusal.other')
  })
  it('a bare name renames in place, a path moves inside the share, and nothing else is accepted', () => {
    expect(renameTarget('a/b', 'x.txt', 'y.txt')).toBe('a/b/y.txt')
    expect(renameTarget('a/b', 'x.txt', '/c/d/y.txt')).toBe('c/d/y.txt')
    expect(renameTarget('a', 'x.txt', 'x.txt')).toBeNull()
    expect(renameTarget('a', 'x.txt', '  ')).toBeNull()
    expect(renameTarget('a', 'x.txt', '../etc/x')).toBeNull()
    expect(renameTarget('a', 'x.txt', 'c/./x')).toBeNull()
    expect(parentOf('a/b/c')).toBe('a/b')
    expect(parentOf('a')).toBe('')
  })
  it('writes are the owner on a writable share; bytes follow what the viewer offers', () => {
    expect(
      fileCapabilities({ owner: true, readOnly: false, download: true, upload: true }),
    ).toEqual({
      canWrite: true,
      canDownload: true,
      canUpload: true,
    })
    expect(fileCapabilities({ owner: true, readOnly: true, download: true, upload: true })).toEqual(
      {
        canWrite: false,
        canDownload: true,
        canUpload: false,
      },
    )
    expect(
      fileCapabilities({ owner: false, readOnly: false, download: true, upload: true }),
    ).toEqual({
      canWrite: false,
      canDownload: true,
      canUpload: false,
    })
    expect(
      fileCapabilities({ owner: true, readOnly: false, download: false, upload: false }),
    ).toEqual({
      canWrite: true,
      canDownload: false,
      canUpload: false,
    })
    // A phone downloads and uploads too: each follows what the viewer offers, not the platform.
    expect(
      fileCapabilities({ owner: true, readOnly: false, download: true, upload: false }),
    ).toEqual({
      canWrite: true,
      canDownload: true,
      canUpload: false,
    })
  })
})
