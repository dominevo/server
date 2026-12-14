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
