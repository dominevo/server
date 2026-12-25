import { describe, expect, it } from 'vitest'
import { type NetShareRoute } from '@dominevo/types'
import { createReachPort, type NetReachClient } from './reach-port.js'

const route: NetShareRoute = {
  protocol: 'sftp',
  connection: {
    target: { address: '10.0.0.5', port: 22, pinnedSha256: 'a'.repeat(64) },
    signIn: { username: 'u', password: 'p' },
  },
}

const notProvided = Object.assign(new Error('No procedure found on path "netReach.share"'), {
  data: { code: 'NOT_IMPLEMENTED' },
})

const unused = {
  mutate: async (): Promise<never> => {
    throw new Error('unused')
  },
}
const missing = {
  mutate: async (): Promise<never> => {
    throw notProvided
  },
}

/** A node that predates the neutral share methods: only the sftp ones answer. */
function outdatedNode(calls: string[]): NetReachClient {
  return {
    capabilities: { getCapability: { query: async () => null } },
    netReach: {
      scanSshHostKey: unused,
      sshOfferShell: unused,
      shareList: missing,
      shareOfferFile: missing,
      shareMkdir: missing,
      shareRename: missing,
      shareRemove: missing,
      shareWriteFromTicket: missing,
      shareProbe: missing,
      shareStat: missing,
      shareOfferRead: missing,
      shareSaveFromTicket: missing,
      shareOfferSaveStream: missing,
      shareOfferDownloadStream: missing,
      shareOfferUploadStream: missing,
      sftpList: {
        mutate: async (input) => {
          calls.push(`sftpList:${input.path}`)
          return { kind: 'listed', path: input.path, entries: [] }
        },
      },
      sftpRemove: {
        mutate: async (input) => {
          calls.push(`sftpRemove:${input.path}`)
          return { kind: 'done' }
        },
      },
      sftpOfferFile: unused,
      sftpRename: unused,
      sftpWriteFromTicket: unused,
      sftpOfferDownloadStream: unused,
      sftpOfferUploadStream: unused,
      shareBackends: {
        query: async (): Promise<never> => {
          throw notProvided
        },
      },
      tcpProbe: missing,
    },
  }
}

describe('reach port against a node that predates the share methods', () => {
  it('retries a list through sftpList', async () => {
    const calls: string[] = []
    const port = createReachPort(outdatedNode(calls))
    expect(await port.shareList('n1', route, '/a')).toEqual({
      kind: 'listed',
      path: '/a',
      entries: [],
    })
    expect(calls).toEqual(['sftpList:/a'])
  })

  it('retries a plain remove through sftpRemove', async () => {
    const calls: string[] = []
    const port = createReachPort(outdatedNode(calls))
    expect(await port.shareRemove('n1', route, '/a', false)).toEqual({
      kind: 'done',
    })
    expect(calls).toEqual(['sftpRemove:/a'])
  })

  it('answers a probe from sftpList on the root', async () => {
    const calls: string[] = []
    const port = createReachPort(outdatedNode(calls))
    expect(await port.shareProbe('n1', route)).toEqual({ kind: 'reachable' })
    expect(calls).toEqual(['sftpList:.'])
  })

  it.each([
    ['mkdir', (p: ReturnType<typeof createReachPort>) => p.shareMkdir('n1', route, '/d')],
    [
      'recursive remove',
      (p: ReturnType<typeof createReachPort>) => p.shareRemove('n1', route, '/d', true),
    ],
    [
      'replace upload',
      (p: ReturnType<typeof createReachPort>) =>
        p.shareOfferUploadStream('n1', 'h', route, '/f', 'replace'),
    ],
  ])('refuses %s with a typed node-outdated reason naming the node', async (_name, run) => {
    const calls: string[] = []
    const result = await run(createReachPort(outdatedNode(calls)))
    expect(result).toMatchObject({
      kind: 'refused',
      reason: 'node-outdated',
    })
    expect(JSON.stringify(result)).toContain('n1')
    expect(calls).toEqual([])
  })

  const save = {
    hostId: 'h',
    route,
    path: '/f',
    guard: { mode: 'create' },
    content: { bytes: 0, sha256: '0'.repeat(64) },
  } as const
  const ticket = { url: 'http://127.0.0.1:1/t', hostNodeId: 'n1', expiresAtMs: 1, declaredBytes: 1 }
  it.each([
    ['file info', (p: ReturnType<typeof createReachPort>) => p.shareStat('n1', route, '/f', true)],
    [
      'a save by ticket',
      (p: ReturnType<typeof createReachPort>) => p.shareSaveFromTicket('n1', save, ticket),
    ],
    [
      'a save by stream',
      (p: ReturnType<typeof createReachPort>) => p.shareOfferSaveStream('n1', save),
    ],
  ])('refuses %s as node-outdated: there is no older way to do it safely', async (_name, run) => {
    const result = await run(createReachPort(outdatedNode([])))
    expect(result).toMatchObject({ kind: 'refused', reason: 'node-outdated' })
  })

  it.each([
    'ticket',
    'node-stream',
  ] as const)('a range asked of a node without them is the whole file, said to be whole (%s)', async (transport) => {
    const client = outdatedNode([])
    const offer = {
      offerId: 'o',
      nodeId: 'n1',
      addonId: 'a',
      purpose: 'net-files-download',
      expiresAtMs: 1,
    }
    const port = createReachPort({
      ...client,
      netReach: {
        ...client.netReach,
        shareOfferFile: {
          mutate: async () => ({ kind: 'offered', name: 'f', size: 9, ticket }),
        },
        shareOfferDownloadStream: {
          mutate: async () => ({ kind: 'offer', name: 'f', size: 9, offer }),
        },
      },
    })
    const range = { start: 3, end: 5 }
    const request = { hostId: 'h', route, path: '/f', range, onlyIfStamp: null, transport }
    expect(await port.shareOfferRead('n1', request)).toEqual({
      kind: 'offered',
      name: 'f',
      size: 9,
      modifiedAt: null,
      ranges: false,
      part: null,
      source: transport === 'ticket' ? { transport, ticket } : { transport, offer },
    })
  })

  const smbRoute: NetShareRoute = {
    protocol: 'smb',
    connection: {
      target: { address: '192.0.2.10', port: 445, share: 'media' },
      signIn: { username: 'u', password: 'p' },
      signing: 'required',
      encryption: 'if-offered',
      minDialect: 'SMB2',
    },
  }

  it('an older node is taken to serve sftp and nothing else', async () => {
    const port = createReachPort(outdatedNode([]))
    expect(await port.shareBackends('n1')).toEqual([
      { protocol: 'sftp', client: 'builtin', state: 'ready', detail: '' },
    ])
  })

  it('an smb call on a node that predates the neutral methods is node-outdated, never sent as sftp', async () => {
    const calls: string[] = []
    const port = createReachPort(outdatedNode(calls))
    const result = await port.shareList('n1', smbRoute, '/')
    expect(result).toMatchObject({ kind: 'refused', reason: 'node-outdated' })
    expect(calls).toEqual([])
  })

  it('a TCP probe on an older node says to update the agent', async () => {
    const port = createReachPort(outdatedNode([]))
    expect(await port.tcpProbe('n1', '192.0.2.10', 445)).toMatchObject({
      kind: 'refused',
      detail: expect.stringContaining('update the agent on n1'),
    })
  })

  it('does not swallow an error that is not a missing method', async () => {
    const client = outdatedNode([])
    const port = createReachPort({
      ...client,
      netReach: {
        ...client.netReach,
        shareList: {
          mutate: async (): Promise<never> => {
            throw new Error('boom')
          },
        },
      },
    })
    await expect(port.shareList('n1', route, '/a')).rejects.toThrow('boom')
  })
})
