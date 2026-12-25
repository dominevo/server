import { describe, expect, it, vi } from 'vitest'
import { HOME } from '../../__fixtures__/documents'
import { type DashboardDraft, draftOf, draftReducer } from '../../model/draft'
import { DraftSaver } from '../draft-saver'
import { createFakePort } from '../fake-port'
import { SaverPool } from '../saver-pool'

const EDITOR = Symbol('editor')
const onCurrent = async (): Promise<void> => undefined

async function setup() {
  const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
  const made = await port.create(HOME)
  if (made.status !== 'saved') throw new Error(made.code)
  const mine = draftReducer(draftOf(made.dashboard), {
    type: 'rename',
    target: { kind: 'dashboard' },
    title: 'Mine',
  })
  return { port, mine }
}

const request = (draft: DashboardDraft) => ({ callerId: 'alice', editor: EDITOR, draft, onCurrent })

describe('SaverPool', () => {
  it('keeps a saver while its save runs, and drops it when it is idle', async () => {
    const { port, mine } = await setup()
    const pool = new SaverPool(port)
    const saving = pool.save(request(mine))
    expect(pool.size).toBe(1)
    expect(await saving).toMatchObject({ status: 'saved' })
    expect(pool.size).toBe(0)
  })

  it('keeps the one with a lost answer until a save is answered', async () => {
    const { port, mine } = await setup()
    const update = vi.fn(port.update).mockRejectedValueOnce(new Error('network down'))
    const pool = new SaverPool({ ...port, update })
    await pool.save(request(mine))
    expect(pool.size).toBe(1)
    await pool.save(request(mine))
    expect(pool.size).toBe(0)
  })

  it('does not keep one for a save the hub was not ready to write', async () => {
    const { port, mine } = await setup()
    const notReady = Object.assign(new Error('starting'), {
      data: { i18n: { code: 'system.dashboards-not-ready' } },
    })
    const pool = new SaverPool({ ...port, update: () => Promise.reject(notReady) })
    await pool.save(request(mine))
    expect(pool.size).toBe(0)
  })
})

describe('DraftSaver', () => {
  it('remembers a content sent again and again without an answer once', async () => {
    const { port, mine } = await setup()
    const update = vi.fn(port.update).mockRejectedValue(new Error('network down'))
    const saver = new DraftSaver({ port: { ...port, update }, callerId: 'alice', onCurrent })
    for (let i = 0; i < 5; i += 1) await saver.save(EDITOR, mine)
    expect(saver.lostSaves).toBe(1)
  })

  it('gives the reason of the hub as it is, and keeps the draft to change', async () => {
    const { port, mine } = await setup()
    const refused = {
      status: 'refused',
      code: 'invalid',
      message: 'the dashboard has more keys than one can hold',
    } as const
    const update = vi.fn(port.update).mockResolvedValueOnce(refused)
    const saver = new DraftSaver({ port: { ...port, update }, callerId: 'alice', onCurrent })
    const before = structuredClone(mine)
    expect(await saver.save(EDITOR, mine)).toEqual(refused)
    expect(mine).toEqual(before)
    expect(update).toHaveBeenCalledTimes(1)
    expect(await saver.save(EDITOR, mine)).toMatchObject({ status: 'saved' })
  })

  it('never sends again on its own: a deleted device is "not ready" first, then named', async () => {
    const { port, mine } = await setup()
    const notReady = Object.assign(new Error('starting'), {
      data: { i18n: { code: 'system.dashboards-not-ready' } },
    })
    const gone = { status: 'refused', code: 'device-not-visible', deviceIds: [101] } as const
    const update = vi.fn(port.update).mockRejectedValueOnce(notReady).mockResolvedValueOnce(gone)
    const saver = new DraftSaver({ port: { ...port, update }, callerId: 'alice', onCurrent })
    expect(await saver.save(EDITOR, mine)).toEqual({
      status: 'failed',
      cause: { code: 'not-ready' },
    })
    expect(update).toHaveBeenCalledTimes(1)
    expect(await saver.save(EDITOR, mine)).toEqual(gone)
    expect(update).toHaveBeenCalledTimes(2)
  })
})
