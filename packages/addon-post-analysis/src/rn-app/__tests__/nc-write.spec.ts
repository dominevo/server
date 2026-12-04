import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { runConfirmedWrite, type WriteEnv } from '../nc-write.js'

const request = {
  action: 'nc.deleteRule',
  input: { ruleId: 'r1' },
  schema: z.object({ success: z.literal(true) }),
  title: 'Delete',
  message: 'Delete the rule?',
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

describe('a confirmed notification write', () => {
  it('sends nothing when the person declines', async () => {
    const call = vi.fn()
    expect(await runConfirmedWrite(env(false, call).env, request)).toBeNull()
    expect(call).not.toHaveBeenCalled()
  })

  it('sends the action once the person agreed, and returns the parsed answer', async () => {
    const call = vi.fn(async () => ({ success: true as const }))
    expect(await runConfirmedWrite(env(true, call).env, request)).toEqual({ success: true })
    expect(call).toHaveBeenCalledWith('nc.deleteRule', { ruleId: 'r1' })
  })

  it('reports a failure and an answer the schema refuses, never swallows them', async () => {
    const boom = env(true, async () => {
      throw new Error('not yours')
    })
    expect(await runConfirmedWrite(boom.env, request)).toBeNull()
    expect(boom.failures).toEqual(['not yours'])
    const bad = env(true, async () => ({ success: false }))
    expect(await runConfirmedWrite(bad.env, request)).toBeNull()
    expect(bad.failures).toHaveLength(1)
  })
})
