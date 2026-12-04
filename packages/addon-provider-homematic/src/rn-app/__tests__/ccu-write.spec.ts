import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { runConfirmedWrite, type WriteEnv } from '../ccu-write.js'

const request = {
  action: 'deleteCcuRoom',
  input: { integrationId: 'ccu-1', id: 'r1' },
  schema: z.object({ ok: z.literal(true) }),
  title: 'Delete',
  message: 'Delete the room?',
  confirmLabel: 'Delete',
  destructive: true,
}

function env(agreed: boolean, call: WriteEnv['call']): { env: WriteEnv; failures: string[] } {
  const failures: string[] = []
  return {
    failures,
    env: { confirm: async () => agreed, call, onFailure: (m) => failures.push(m) },
  }
}

describe('a confirmed CCU write', () => {
  it('sends nothing when the operator declines', async () => {
    const call = vi.fn()
    const { env: e } = env(false, call)
    expect(await runConfirmedWrite(e, request)).toBeNull()
    expect(call).not.toHaveBeenCalled()
  })

  it('sends the action with confirmed:true once the operator agreed, and returns the answer', async () => {
    const call = vi.fn(async () => ({ ok: true as const }))
    const { env: e } = env(true, call)
    expect(await runConfirmedWrite(e, request)).toEqual({ ok: true })
    expect(call).toHaveBeenCalledWith('deleteCcuRoom', {
      integrationId: 'ccu-1',
      id: 'r1',
      confirmed: true,
    })
  })

  it('never lets the caller pre-set the flag to skip the question', async () => {
    const call = vi.fn()
    const { env: e } = env(false, call)
    await runConfirmedWrite(e, { ...request, input: { ...request.input, confirmed: true } })
    expect(call).not.toHaveBeenCalled()
  })

  it('treats an answer that does not match the schema as a failure', async () => {
    const { env: e, failures } = env(true, async () => ({ ok: false }))
    expect(await runConfirmedWrite(e, request)).toBeNull()
    expect(failures).toHaveLength(1)
  })

  it('reports a failure and resolves null instead of throwing', async () => {
    const { env: e, failures } = env(true, async () => {
      throw new Error('CCU said no')
    })
    expect(await runConfirmedWrite(e, request)).toBeNull()
    expect(failures).toEqual(['CCU said no'])
  })
})
