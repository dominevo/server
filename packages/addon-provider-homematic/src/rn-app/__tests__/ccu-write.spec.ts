import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { runConfirmedSequence, runConfirmedWrite, type WriteEnv } from '../ccu-write.js'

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

describe('a confirmed sequence of CCU writes', () => {
  const sequence = {
    steps: [
      { action: 'renameCcuDevice', input: { address: 'A1' } },
      { action: 'confirmCcuInboxDevice', input: { address: 'A1' } },
    ],
    title: 'Save',
    message: 'Rename and confirm?',
    confirmLabel: 'Save',
  }

  it('asks once, then runs every step confirmed, in order', async () => {
    const call = vi.fn().mockResolvedValue({})
    const confirm = vi.fn().mockResolvedValue(true)
    const done = await runConfirmedSequence({ confirm, call, onFailure: () => undefined }, sequence)
    expect(done).toBe(2)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(call.mock.calls).toEqual([
      ['renameCcuDevice', { address: 'A1', confirmed: true }],
      ['confirmCcuInboxDevice', { address: 'A1', confirmed: true }],
    ])
  })

  it('sends nothing when declined, and stops at the first failure reporting it', async () => {
    const declined = vi.fn()
    expect(
      await runConfirmedSequence(
        { confirm: async () => false, call: declined, onFailure: () => undefined },
        sequence,
      ),
    ).toBe(0)
    expect(declined).not.toHaveBeenCalled()

    const call = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('inbox'))
    const failures: string[] = []
    const done = await runConfirmedSequence(
      { confirm: async () => true, call, onFailure: (m) => failures.push(m) },
      sequence,
    )
    expect(done).toBe(1)
    expect(failures).toEqual(['inbox'])
  })

  it('fails a step whose answer does not match its schema, and stops there', async () => {
    const call = vi.fn().mockResolvedValue({ unexpected: true })
    const failures: string[] = []
    const done = await runConfirmedSequence(
      { confirm: async () => true, call, onFailure: (m) => failures.push(m) },
      {
        ...sequence,
        steps: [
          { ...sequence.steps[0]!, schema: z.object({ device: z.string() }) },
          sequence.steps[1]!,
        ],
      },
    )
    expect(done).toBe(0)
    expect(call).toHaveBeenCalledTimes(1)
    expect(failures).toHaveLength(1)
  })
})
