/** @vitest-environment jsdom */
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MeshRemoveNodeResult } from '@dominevo/types'
import { EN, IT, translatorFor } from '../i18n/index.js'

interface Asked {
  readonly title: string
  readonly message?: string
  readonly confirmLabel?: string
  readonly destructive?: boolean
}
const asked: Asked[] = []
const noticed: Asked[] = []
let answers: boolean[] = []

vi.mock('@dominevo/viewer-kit', () => ({
  useConfirm: () => async (options: Asked) => {
    asked.push(options)
    return answers.shift() ?? false
  },
  useNotice: () => (options: Asked) => {
    noticed.push(options)
  },
}))
vi.mock('../use-z2m-t.js', () => ({ useZ2mT: () => translatorFor('en') }))

const { useRemoveNode } = await import('../use-remove-node.js')

const NODE = { nodeKey: '0xa', label: 'Door' }
const OPTIONS = { force: false, block: false }

function hook(results: ReadonlyArray<MeshRemoveNodeResult | Error>, supportsForceRemove = true) {
  const queue = [...results]
  const removeNode = vi.fn(async (): Promise<MeshRemoveNodeResult> => {
    const next = queue.shift()
    if (next === undefined) throw new Error('unexpected call')
    if (next instanceof Error) throw next
    return next
  })
  const { result } = renderHook(() =>
    useRemoveNode({ api: { removeNode }, networkId: 'n1', features: { supportsForceRemove } }),
  )
  return { remove: result.current, removeNode }
}

beforeEach(() => {
  asked.length = 0
  noticed.length = 0
  answers = []
})

describe('useRemoveNode', () => {
  it('says before removing that the device also leaves Dominevo, in both languages', async () => {
    const h = hook([])
    expect(await h.remove(NODE, OPTIONS)).toBe(false)
    expect(h.removeNode).not.toHaveBeenCalled()
    expect(asked[0]).toMatchObject({ title: 'Remove Door?', destructive: true })
    expect(asked[0]?.message).toMatch(/also deleted from Dominevo.*new device/)
    expect(EN.strings['z2m.remove.message']).toMatch(/[Rr]ules/)
    expect(IT.strings['z2m.remove.message']).toMatch(/anche da Dominevo.*nuovo dispositivo/)
  })

  it('a refusal offers Remove anyway, which retries with force', async () => {
    answers = [true, true]
    const h = hook([{ removed: false, error: 'device did not answer' }, { removed: true }])
    expect(await h.remove(NODE, { force: false, block: true })).toBe(true)
    expect(asked[1]).toMatchObject({
      message: 'device did not answer',
      confirmLabel: 'Remove anyway',
      destructive: true,
    })
    expect(h.removeNode.mock.calls).toEqual([
      ['n1', '0xa', { force: false, block: true }],
      ['n1', '0xa', { force: true, block: true }],
    ])
  })

  it('a refusal not retried stays a refusal', async () => {
    answers = [true, false]
    const h = hook([{ removed: false, error: 'no' }])
    expect(await h.remove(NODE, OPTIONS)).toBe(false)
    expect(h.removeNode).toHaveBeenCalledTimes(1)
  })

  it('offers no force when it was already used, or the server has none', async () => {
    answers = [true]
    expect(
      await hook([{ removed: false, error: 'no' }]).remove(NODE, { force: true, block: false }),
    ).toBe(false)
    answers = [true]
    expect(await hook([{ removed: false }], false).remove(NODE, OPTIONS)).toBe(false)
    expect(asked).toHaveLength(2)
    expect(noticed.map((n) => n.message)).toEqual(['no', 'The network refused.'])
  })

  it('off the network but not deleted from Dominevo is said, and can be tried again', async () => {
    answers = [true, true]
    const h = hook([{ removed: true, error: 'the hub is busy' }, { removed: true }])
    expect(await h.remove(NODE, OPTIONS)).toBe(true)
    expect(asked[1]).toMatchObject({
      title: 'Removed from the network, still in Dominevo',
      message: 'the hub is busy',
      confirmLabel: 'Try again',
    })
    expect(h.removeNode).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['refused', { removed: false, error: 'server not connected' }],
    ['failed', new Error('server not connected')],
  ] as const)('a try again that is %s still says the node left, and the list is refreshed', async (_how, second) => {
    answers = [true, true, false]
    const h = hook([{ removed: true, error: 'the hub is busy' }, second])
    expect(await h.remove(NODE, OPTIONS)).toBe(true)
    expect(noticed).toEqual([])
    expect(asked).toHaveLength(3)
    expect(asked[2]).toMatchObject({
      title: 'Removed from the network, still in Dominevo',
      message:
        'The device left the Zigbee network, but it is still in Dominevo: server not connected',
      confirmLabel: 'Try again',
    })
    expect(asked[2]?.destructive).toBeUndefined()
    expect(h.removeNode.mock.calls.map((call) => call.at(-1))).toEqual([OPTIONS, OPTIONS])
    expect(IT.strings['z2m.remove.stillInDominevo']).toMatch(/ancora in Dominevo/)
  })

  it('a call that fails is told and is not a removal', async () => {
    answers = [true]
    expect(await hook([new Error('offline')]).remove(NODE, OPTIONS)).toBe(false)
    expect(noticed[0]).toMatchObject({ message: 'offline' })
  })
})
