import { describe, expect, it } from 'vitest'
import { resolveSharePath } from '../hosts/share-path.js'
import { ALICE, hostInput, hubFixture, shareInput, keyOf } from './hub-fixture.js'

const KEYCHAIN_MARKER = {
  $secret: 'secret://net-tools/addon/identities[i1].password',
  v: 1,
}

/** A host on `node-02` with a host sign-in, one SFTP share rooted at `/volume1`, and a pinned key. */
async function browsable(
  fx: ReturnType<typeof hubFixture>,
  options: { pin: boolean } = { pin: true },
) {
  const identity = await fx.hosts.saveIdentity({
    label: 'nas-admin',
    username: 'admin',
    method: 'password',
    password: 'fixture-host-secret',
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
    share: shareInput({ protocol: 'sftp', name: 'home', startPath: '/volume1' }),
  })
  if (share === null) throw new Error('share not added')
  if (options.pin) {
    await fx.hosts.checkHostKey({ hostId: host.id })
    await fx.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })
  }
  fx.calls.length = 0
  return { host, share }
}

describe('net-files', () => {
  it('lists from the host reach node, with the pinned key and the host sign-in', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx)
    const result = await fx.files.list({
      hostId: host.id,
      shareId: share.id,
      path: 'configs',
    })
    expect(result).toEqual({
      kind: 'listed',
      path: '/volume1/configs',
      entries: [],
    })
    expect(fx.calls).toEqual([
      {
        op: 'list',
        nodeId: 'node-02',
        protocol: 'sftp',
        target: {
          address: 'nas.example.com',
          port: 22,
          pinnedSha256: keyOf('a').sha256,
        },
        signIn: { username: 'admin', password: 'fixture-host-secret' },
        path: '/volume1/configs',
      },
    ])
  })

  it('without a pinned key nothing is connected and no secret leaves the hub', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx, { pin: false })
    expect(await fx.files.list({ hostId: host.id, shareId: share.id, path: '' })).toEqual({
      kind: 'refused',
      reason: 'host-key-unknown',
    })
    expect(
      await fx.files.offerFile({
        hostId: host.id,
        shareId: share.id,
        path: 'a',
      }),
    ).toEqual({
      kind: 'refused',
      reason: 'host-key-unknown',
    })
    expect(fx.calls).toEqual([])
  })

  it('a share on another port needs its own confirmed key, pinned for that port only', async () => {
    const fx = hubFixture()
    const { host } = await browsable(fx)
    const share = await fx.hosts.addShare({
      hostId: host.id,
      share: shareInput({
        protocol: 'sftp',
        name: 'alt',
        startPath: '/srv',
        port: 2222,
      }),
    })
    if (share === null) throw new Error('share not added')
    fx.calls.length = 0
    // The pin was confirmed for port 22. Port 2222 may be another server: no key
    // was ever confirmed there, so nothing connects and no secret leaves the hub.
    expect(await fx.files.list({ hostId: host.id, shareId: share.id, path: '' })).toEqual({
      kind: 'refused',
      reason: 'host-key-unknown',
    })
    expect(fx.calls).toEqual([])

    // Port 2222 presents another key; the operator confirms THAT one for THAT port.
    fx.presenting.key = keyOf('c')
    expect(await fx.hosts.checkHostKey({ hostId: host.id, port: 2222 })).toEqual({
      state: 'unknown',
      presented: keyOf('c'),
    })
    expect(fx.calls.at(-1)).toMatchObject({ op: 'scan', port: 2222 })
    await fx.hosts.trustHostKey({
      hostId: host.id,
      port: 2222,
      sha256: keyOf('c').sha256,
    })
    await fx.files.list({ hostId: host.id, shareId: share.id, path: '' })
    expect(fx.calls.at(-1)).toMatchObject({
      op: 'list',
      target: { port: 2222, pinnedSha256: keyOf('c').sha256 },
    })
    // The SSH port keeps its own pin: two ports, two keys.
    expect((await fx.hosts.listKnownHosts({})).map((k) => [k.port, k.hostKey.sha256])).toEqual([
      [22, keyOf('a').sha256],
      [2222, keyOf('c').sha256],
    ])
  })

  it('a move is resolved inside the share on both ends and can never leave it', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx)
    expect(
      await fx.files.rename({
        hostId: host.id,
        shareId: share.id,
        path: 'docs/a.txt',
        toPath: '../../etc/passwd',
      }),
    ).toEqual({ kind: 'done' })
    expect(fx.calls).toMatchObject([
      {
        op: 'rename',
        nodeId: 'node-02',
        path: '/volume1/docs/a.txt',
        to: '/volume1/etc/passwd',
      },
    ])
  })

  it('never renames, replaces or deletes the share folder itself', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx)
    const at = { hostId: host.id, shareId: share.id }
    expect(await fx.files.remove({ ...at, path: '' })).toMatchObject({
      reason: 'failed',
    })
    expect(await fx.files.remove({ ...at, path: 'a/..' })).toMatchObject({
      reason: 'failed',
    })
    expect(await fx.files.rename({ ...at, path: 'a', toPath: '..' })).toMatchObject({
      reason: 'failed',
    })
    expect(fx.calls).toEqual([])
  })

  it('a read-only share refuses every write before anything is resolved or sent', async () => {
    const fx = hubFixture()
    const { host } = await browsable(fx)
    const share = await fx.hosts.addShare({
      hostId: host.id,
      share: shareInput({ protocol: 'sftp', name: 'archive', readOnly: true }),
    })
    if (share === null) throw new Error('share not added')
    fx.calls.length = 0
    const at = { hostId: host.id, shareId: share.id }
    const ticket = {
      url: 'http://127.0.0.1:1/t',
      hostNodeId: 'hub',
      expiresAtMs: 1,
      declaredBytes: 1,
    }
    for (const result of [
      await fx.files.remove({ ...at, path: 'a' }),
      await fx.files.mkdir({ ...at, path: 'a' }),
      await fx.files.rename({ ...at, path: 'a', toPath: 'b' }),
      await fx.files.upload({ ...at, path: 'a', ticket }),
    ])
      expect(result).toMatchObject({ kind: 'refused', reason: 'read-only' })
    expect(fx.calls).toEqual([])
    // Reading it still works.
    expect(await fx.files.list({ ...at, path: '' })).toMatchObject({
      kind: 'listed',
    })
  })

  it('what a browsing person sees of a host carries no address, sign-in or terminal setting', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx)
    const seen = await fx.files.listBrowsable({})
    expect(seen).toEqual([
      {
        hostId: host.id,
        label: 'Office NAS',
        system: 'other',
        group: null,
        shares: [
          {
            id: share.id,
            protocol: 'sftp',
            name: 'home',
            label: null,
            readOnly: false,
            browsable: true,
            unbrowsableReason: null,
          },
        ],
      },
    ])
    expect(JSON.stringify(seen)).not.toContain('nas.example.com')
  })

  it('a changed key stops the listing and names what was presented', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx)
    fx.presenting.key = keyOf('b')
    expect(await fx.files.list({ hostId: host.id, shareId: share.id, path: '' })).toEqual({
      kind: 'refused',
      reason: 'host-key-changed',
      presented: keyOf('b'),
    })
    // The node was told the OLD pin, so it is the node that hangs up — the hub never re-pins.
    const sent = fx.calls[0]?.target
    expect(sent !== undefined && 'pinnedSha256' in sent ? sent.pinnedSha256 : null).toBe(
      keyOf('a').sha256,
    )
  })

  it('a share with its own identity signs in with it, not with the host one', async () => {
    const fx = hubFixture()
    const { host } = await browsable(fx)
    const own = await fx.hosts.saveIdentity({
      label: 'backup',
      username: 'backup',
      method: 'password',
      password: 'fixture-share-secret',
    })
    const share = await fx.hosts.addShare({
      hostId: host.id,
      share: shareInput({
        protocol: 'sftp',
        name: 'backup',
        identityId: own.id,
      }),
    })
    if (share === null) throw new Error('share not added')
    await fx.files.list({ hostId: host.id, shareId: share.id, path: '' })
    expect(fx.calls[0]).toMatchObject({
      signIn: { username: 'backup', password: 'fixture-share-secret' },
      target: { port: 22 },
      path: '/',
    })
  })

  it('offers a file as a ticket minted on the reach node', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx)
    const offer = await fx.files.offerFile({
      hostId: host.id,
      shareId: share.id,
      path: 'a/b.bin',
    })
    expect(offer).toMatchObject({
      kind: 'offered',
      reachNodeId: 'node-02',
      ticket: { hostNodeId: 'node-02' },
    })
    expect(fx.calls[0]).toMatchObject({
      op: 'offer',
      nodeId: 'node-02',
      path: '/volume1/a/b.bin',
    })
  })

  it('a download check looks at the folder through the same route and never mints an offer', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx)
    const at = (path: string) => ({ hostId: host.id, shareId: share.id, path })
    fx.listing.entries = [
      {
        name: 'b.bin',
        kind: 'file',
        size: 3,
        modifiedAt: null,
        permissions: null,
      },
      {
        name: 'sub',
        kind: 'folder',
        size: null,
        modifiedAt: null,
        permissions: null,
      },
    ]
    expect(await fx.files.checkFile(at('a/b.bin'))).toEqual({ kind: 'file' })
    expect(await fx.files.checkFile(at('a/sub'))).toMatchObject({
      reason: 'not-a-file',
    })
    expect(await fx.files.checkFile(at('a/gone.bin'))).toMatchObject({
      reason: 'not-found',
    })
    expect(
      fx.calls.filter((c) => c.op !== 'node-offline').map(({ op, path }) => ({ op, path })),
    ).toEqual([
      { op: 'list', path: '/volume1/a' },
      { op: 'list', path: '/volume1/a' },
      { op: 'list', path: '/volume1/a' },
    ])
  })

  it('creates a folder inside the share, resolved under its start folder, and never the share folder itself', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx)
    const at = { hostId: host.id, shareId: share.id }
    expect(await fx.files.mkdir({ ...at, path: 'docs/new' })).toEqual({ kind: 'done' })
    expect(fx.calls).toMatchObject([
      { op: 'mkdir', nodeId: 'node-02', protocol: 'sftp', path: '/volume1/docs/new' },
    ])
    fx.calls.length = 0
    expect(await fx.files.mkdir({ ...at, path: '' })).toMatchObject({
      kind: 'refused',
      reason: 'exists',
    })
    expect(await fx.files.mkdir({ ...at, path: '../../escape' })).toEqual({ kind: 'done' })
    expect(fx.calls).toMatchObject([{ op: 'mkdir', path: '/volume1/escape' }])
  })

  it('a share whose protocol the reach node does not serve is refused by that node, by name', async () => {
    const fx = hubFixture()
    const { host } = await browsable(fx)
    const smb = await fx.hosts.addShare({
      hostId: host.id,
      share: shareInput({ protocol: 'smb', name: 'media' }),
    })
    fx.calls.length = 0
    const refused = await fx.files.mkdir({ hostId: host.id, shareId: smb?.id ?? '', path: 'x' })
    expect(refused).toMatchObject({ kind: 'refused', reason: 'kind-not-supported' })
    expect(JSON.stringify(refused)).toContain('node-02')
  })

  it('offers only the protocols a backend serves', async () => {
    const fx = hubFixture()
    expect(await fx.files.listProtocols({})).toEqual({ known: true, protocols: ['sftp'] })
    expect(await fx.files.listProtocols({ reachNodeId: 'node-02' })).toEqual({
      known: true,
      protocols: ['sftp'],
    })
  })

  it('names why a share cannot be browsed', async () => {
    const fx = hubFixture()
    const { host, share } = await browsable(fx)
    const smb = await fx.hosts.addShare({
      hostId: host.id,
      share: shareInput({ protocol: 'smb', name: 'media' }),
    })
    const reasonOf = async (hostId: string, shareId: string) => {
      const result = await fx.files.list({ hostId, shareId, path: '' })
      return result.kind === 'refused' ? result.reason : result.kind
    }
    expect(await reasonOf('nope', share.id)).toBe('unknown-host')
    expect(await reasonOf(host.id, 'nope')).toBe('unknown-share')
    expect(await reasonOf(host.id, smb?.id ?? '')).toBe('kind-not-supported')
    const visible = (await fx.files.listBrowsable({})).flatMap((h) => h.shares)
    expect(visible.find((s) => s.id === smb?.id)).toMatchObject({ browsable: false })
    expect(visible.find((s) => s.id === share.id)).toMatchObject({ browsable: true })

    await fx.hosts.updateHost({
      hostId: host.id,
      host: hostInput({ ...host, identityId: null }),
    })
    expect(await reasonOf(host.id, share.id)).toBe('no-sign-in')
    // Only the smb share reached its node (which refused it by name); nothing else was sent.
    expect(fx.calls.filter((c) => c.protocol !== 'smb')).toEqual([])
  })

  it('a sign-in the keychain cannot serve is unavailable, never sent as a marker', async () => {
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
    const host = await fx.hosts.createHost(
      hostInput({
        label: 'h',
        address: '192.0.2.14',
        identityId: 'i1',
      }),
    )
    const share = await fx.hosts.addShare({
      hostId: host.id,
      share: shareInput({ protocol: 'sftp', name: 'home' }),
    })
    await fx.hosts.checkHostKey({ hostId: host.id })
    await fx.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })
    fx.calls.length = 0
    expect(
      await fx.files.list({
        hostId: host.id,
        shareId: share?.id ?? '',
        path: '',
      }),
    ).toMatchObject({ kind: 'refused', reason: 'sign-in-unavailable' })
    expect(fx.calls).toEqual([])
  })

  it('a path can never climb above the share start folder', () => {
    expect(resolveSharePath('/volume1', '')).toBe('/volume1')
    expect(resolveSharePath('/volume1/', 'a/../b')).toBe('/volume1/b')
    expect(resolveSharePath('/volume1', '../../etc/passwd')).toBe('/volume1/etc/passwd')
    expect(resolveSharePath('', '..')).toBe('/')
    expect(resolveSharePath('', 'docs/')).toBe('/docs')
  })

  describe('stream offers for a host another node reaches', () => {
    it('ask the reach node with the host id, the pinned key and the sign-in, and name the node in the answer', async () => {
      const fx = hubFixture()
      const { host, share } = await browsable(fx)
      fx.streamAnswer.read = {
        kind: 'offered',
        name: 'a.bin',
        size: 3,
        modifiedAt: null,
        ranges: true,
        part: null,
        source: {
          transport: 'node-stream',
          offer: {
            offerId: 'o1',
            nodeId: 'node-02',
            addonId: '@dominevo/addon-net-tools',
            purpose: 'net-files-download',
            expiresAtMs: 1,
          },
        },
      }
      const result = await fx.filesService.offerRead({
        owner: ALICE.userId,
        hostId: host.id,
        shareId: share.id,
        path: 'a.bin',
        range: null,
        onlyIfStamp: null,
        transport: 'node-stream',
      })
      expect(result).toMatchObject({ kind: 'offered', reachNodeId: 'node-02', size: 3 })
      expect(fx.calls.find((c) => c.op === 'offer-read')).toMatchObject({
        nodeId: 'node-02',
        hostId: host.id,
        path: '/volume1/a.bin',
        target: { pinnedSha256: keyOf('a').sha256 },
      })
    })

    it('refuse an offline node before the keychain is asked for anything', async () => {
      const fx = hubFixture()
      const { host, share } = await browsable(fx)
      fx.offline.add('node-02')
      const down = await fx.filesService.offerRead({
        owner: ALICE.userId,
        hostId: host.id,
        shareId: share.id,
        path: 'a.bin',
        range: null,
        onlyIfStamp: null,
        transport: 'node-stream',
      })
      const up = await fx.filesService.offerUploadStream({
        owner: ALICE.userId,
        hostId: host.id,
        shareId: share.id,
        path: 'a.bin',
      })
      expect(down).toMatchObject({ kind: 'refused', reason: 'node-offline' })
      expect(up).toMatchObject({ kind: 'refused', reason: 'node-offline' })
      // Only the liveness question went out: no sign-in, no pinned key, nothing was minted.
      expect(fx.calls.filter((c) => c.op !== 'node-offline')).toEqual([])
    })

    it('answer a download check with a typed refusal when the reach node is offline or silent', async () => {
      const fx = hubFixture()
      const { host, share } = await browsable(fx)
      const check = {
        owner: ALICE.userId,
        hostId: host.id,
        shareId: share.id,
        path: 'a.bin',
      }
      fx.offline.add('node-02')
      expect(await fx.filesService.checkFile(check)).toMatchObject({
        kind: 'refused',
        reason: 'node-offline',
      })
      expect(fx.calls.some((c) => c.op === 'list')).toBe(false)
      fx.offline.clear()
      fx.reach.shareList = async () => {
        throw new Error('node went away')
      }
      expect(await fx.filesService.checkFile(check)).toMatchObject({
        kind: 'refused',
        reason: 'node-unreachable',
      })
    })

    it("treat another person's host as unknown and ask nobody", async () => {
      const fx = hubFixture()
      const { host, share } = await browsable(fx)
      const result = await fx.filesService.offerUploadStream({
        owner: 'user-bob',
        hostId: host.id,
        shareId: share.id,
        path: 'a.bin',
      })
      expect(result).toMatchObject({ kind: 'refused', reason: 'unknown-host' })
      expect(fx.calls).toEqual([])
    })

    it('write a NEW file unless the person said to replace the one that is there', async () => {
      const fx = hubFixture()
      const { host, share } = await browsable(fx)
      const at = { owner: ALICE.userId, hostId: host.id, shareId: share.id, path: 'a.bin' }
      const ticket = {
        url: 'http://127.0.0.1:1/t',
        hostNodeId: 'hub',
        expiresAtMs: 1,
        declaredBytes: 1,
      }
      fx.calls.length = 0
      await fx.filesService.upload({ ...at, ticket })
      await fx.filesService.upload({ ...at, ticket, replace: true })
      await fx.filesService.offerUploadStream(at)
      await fx.filesService.offerUploadStream({ ...at, replace: true })
      expect(fx.calls.filter((c) => c.op === 'write').map((c) => c.mode)).toEqual([
        'create',
        'replace',
      ])
      expect(fx.calls.filter((c) => c.op === 'offer-upload').map((c) => c.mode)).toEqual([
        'create',
        'replace',
      ])
    })

    it('refuse an upload onto the share folder itself without asking the node', async () => {
      const fx = hubFixture()
      const { host, share } = await browsable(fx)
      const root = await fx.filesService.offerUploadStream({
        owner: ALICE.userId,
        hostId: host.id,
        shareId: share.id,
        path: '',
      })
      expect(root).toMatchObject({ kind: 'refused', reason: 'failed' })
      expect(fx.calls.filter((c) => c.op === 'offer-upload')).toEqual([])
    })
  })
})
