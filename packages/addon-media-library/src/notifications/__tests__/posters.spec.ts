import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { recordingLogger } from '../../__tests__/helpers.js'
import { type PosterDeps, ReadyPosters } from '../posters.js'

function rig(over: Partial<PosterDeps> = {}) {
  const calls: string[] = []
  const reads: unknown[] = []
  const logger = recordingLogger()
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
          calls.push(`own:${ids.join(',')}`)
          return { committed: ids }
        },
      },
    },
    logger,
    ...over,
  })
  return { posters, calls, reads, logger }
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
      [{ artifactId: 'old', readers: null }],
      async () => void calls.push('note'),
    )
    expect(id).toBe('new')
    expect(calls).toEqual(['import', 'note', 'own:old,new'])
    expect(reads).toEqual([{ kind: 'users', userIds: ['u'] }])
  })

  it('without bytes, or refused, answers none and says why', async () => {
    const none = rig({ load: async () => null })
    expect(await none.posters.file('o', 'i', ['u'], [], async () => {})).toBeNull()
    const big = rig({
      load: async () => ({ bytes: randomBytes(6 * 1024 * 1024), mime: 'image/png' }),
    })
    expect(await big.posters.file('o', 'i', ['u'], [], async () => {})).toBeNull()
    expect(big.calls).toEqual([])
    const refused = rig()
    expect(await refused.posters.file('o', 'i', ['u'], [], async () => {})).toBeNull()
    for (const { logger } of [none, big, refused]) expect(logger.lines).toHaveLength(1)
  })
})
