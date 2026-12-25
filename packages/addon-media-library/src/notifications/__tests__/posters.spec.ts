import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { type PosterDeps, ReadyPosters } from '../posters.js'

const api = { commit: async (ids: readonly string[]) => ({ committed: ids }) }

function rig(over: Partial<PosterDeps> = {}) {
  const calls: string[] = []
  const reads: unknown[] = []
  const posters = new ReadyPosters({
    load: async () => ({ bytes: Buffer.from('x'), mime: 'image/jpeg' }),
    peerBytes: {
      offerBuffer: async () => ({
        kind: 'refused',
        code: 'offer-exhausted',
        detail: '',
      }),
    },
    api: {
      importTicket: {
        mutate: async ({ read }) => {
          calls.push('import')
          reads.push(read)
          return { ok: true, artifact: { id: 'new' } }
        },
      },
      setOwned: {
        mutate: async ({ ids }) => {
          const answer = await api.commit(ids)
          calls.push(`own:${ids.join(',')}`)
          return answer
        },
      },
    },
    ...over,
  })
  return { posters, calls, reads }
}

const ticket = {
  url: 'http://127.0.0.1:1/t',
  hostNodeId: 'hub',
  expiresAtMs: 1,
  declaredBytes: 1,
}

describe('the poster in the hub store', () => {
  it('is noted between the import and the commit, for the named readers only', async () => {
    const { posters, calls, reads } = rig({
      peerBytes: { offerBuffer: async () => ({ kind: 'ticket', ticket }) },
    })
    const id = await posters.file(
      'o',
      'i',
      ['u'],
      [{ artifactId: 'old', readers: null, committed: true }],
      async ({ committed }) => void calls.push(committed ? 'note:committed' : 'note'),
    )
    expect(id).toEqual({ id: 'new' })
    expect(calls).toEqual(['import', 'note', 'own:old,new', 'note:committed'])
    expect(reads).toEqual([{ kind: 'users', userIds: ['u'] }])
  })

  it('without bytes, or refused, answers why', async () => {
    const none = rig({ load: async () => null })
    expect(await none.posters.file('o', 'i', ['u'], [], async () => {})).toEqual({
      why: 'no-poster',
    })
    const big = rig({
      load: async () => ({ bytes: randomBytes(6 * 1024 * 1024), mime: 'image/png' }),
    })
    expect(await big.posters.file('o', 'i', ['u'], [], async () => {})).toEqual({
      why: 'too-large',
    })
    expect(big.calls).toEqual([])
    const refused = rig()
    expect(await refused.posters.file('o', 'i', ['u'], [], async () => {})).toEqual({
      why: 'offer-refused',
      detail: 'offer-exhausted',
    })
  })

  it('a commit that fails is no picture, and is never noted as committed', async () => {
    const { posters, calls } = rig({
      peerBytes: { offerBuffer: async () => ({ kind: 'ticket', ticket }) },
    })
    vi.spyOn(api, 'commit').mockRejectedValueOnce(new Error('hub busy'))
    const filed = await posters.file('o', 'i', ['u'], [], async ({ committed }) => {
      calls.push(`note:${String(committed)}`)
    })
    expect(filed).toMatchObject({ why: 'failed' })
    expect(calls).toEqual(['import', 'note:false'])
  })
})
