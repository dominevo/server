import { describe, expect, it } from 'vitest'
import type { KitCapClient } from '@dominevo/viewer-kit'
import { makeNetActions } from '../net-actions.js'
import { newShareDraft, toShareBody } from '../net-share.js'
import { hostFixture } from './net-fixtures.js'

interface Call {
  readonly kind: 'query' | 'mutate'
  readonly cap: string
  readonly method: string
  readonly input: unknown
}

function fakeClient(answer: (cap: string, method: string) => unknown): {
  client: KitCapClient
  calls: Call[]
} {
  const calls: Call[] = []
  const client: KitCapClient = {
    query: async (cap, method, input) => {
      calls.push({ kind: 'query', cap, method, input })
      return answer(cap, method)
    },
    mutate: async (cap, method, input) => {
      calls.push({ kind: 'mutate', cap, method, input })
      return answer(cap, method)
    },
  }
  return { client, calls }
}

describe('the writers', () => {
  it('every write is a mutation on the owning cap, never a query', async () => {
    const { client, calls } = fakeClient((_cap, method) =>
      method === 'removeHost'
        ? { removed: true }
        : method === 'list'
          ? { kind: 'listed', path: '', entries: [] }
          : { kind: 'done' },
    )
    const actions = makeNetActions(client)
    await actions.removeHost('h1')
    await actions.listFolder('h1', 's1', 'a')
    await actions.renameEntry('h1', 's1', 'a/x', 'a/y')
    await actions.removeEntry('h1', 's1', 'a/y')
    expect(calls.every((c) => c.kind === 'mutate')).toBe(true)
    expect(calls.map((c) => `${c.cap}.${c.method}`)).toEqual([
      'netHosts.removeHost',
      'netFiles.list',
      'netFiles.rename',
      'netFiles.remove',
    ])
    expect(calls[2]?.input).toEqual({ hostId: 'h1', shareId: 's1', path: 'a/x', toPath: 'a/y' })
  })
  it('adds a share with every field the sheet holds, the start folder included', async () => {
    const { client, calls } = fakeClient(() => ({}))
    const share = toShareBody({
      protocol: 'sftp',
      name: 'files',
      label: 'Docs',
      startPath: '/volume1/docs',
      port: '2200',
      identityId: 'i1',
      readOnly: true,
      smbSigning: 'required',
      smbEncryption: 'if-offered',
      smbMinDialect: 'SMB2',
    })
    await makeNetActions(client).addShare('h1', share)
    expect(calls[0]).toMatchObject({ cap: 'netHosts', method: 'addShare', kind: 'mutate' })
    expect(calls[0]?.input).toEqual({
      hostId: 'h1',
      share: {
        protocol: 'sftp',
        name: 'files',
        label: 'Docs',
        startPath: '/volume1/docs',
        port: 2200,
        identityId: 'i1',
        readOnly: true,
      },
    })
  })
  it('edits a share through updateShare with the same body', async () => {
    const { client, calls } = fakeClient(() => ({}))
    const share = toShareBody({
      ...newShareDraft(hostFixture(), ['sftp']),
      name: 'files',
      startPath: '/a',
    })
    await makeNetActions(client).updateShare('h1', 's1', share)
    expect(calls[0]).toMatchObject({ cap: 'netHosts', method: 'updateShare', kind: 'mutate' })
    expect(calls[0]?.input).toMatchObject({
      hostId: 'h1',
      shareId: 's1',
      share: { protocol: 'sftp', name: 'files', startPath: '/a' },
    })
  })
  it('a malformed answer is an error, not an empty success', async () => {
    const { client } = fakeClient(() => ({ removed: 'yes' }))
    await expect(makeNetActions(client).removeHost('h1')).rejects.toThrow()
  })
  it('returns the host the hub stored, parsed', async () => {
    const { client } = fakeClient(() => hostFixture({ label: 'Saved' }))
    expect((await makeNetActions(client).createHost({ label: 'x' })).label).toBe('Saved')
  })
  it('a refusal comes back as data the caller reads', async () => {
    const { client } = fakeClient(() => ({ kind: 'refused', reason: 'read-only' }))
    expect(await makeNetActions(client).removeEntry('h', 's', 'p')).toEqual({
      kind: 'refused',
      reason: 'read-only',
    })
  })
})
