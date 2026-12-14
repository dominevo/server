/**
 * `net-files` transfer methods (planning#1182): all six are `protected` and `caller: 'required'`
 * (the router stamps who is asking; a session never names an owner), and a malformed input never
 * reaches the provider.
 */
import { type CapabilityDefinition, netFilesCapability, resolveMethodAuth } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const def: CapabilityDefinition = netFilesCapability

const METHODS = [
  'startTransfer',
  'listTransfers',
  'resolveConflict',
  'cancelTransfer',
  'retryFailed',
  'dismissTransfer',
] as const

const at = { hostId: 'h1', shareId: 's1', path: '/a' }
const INPUTS: Readonly<Record<(typeof METHODS)[number], Record<string, unknown>>> = {
  startTransfer: { operation: 'copy', sources: [at], destination: { ...at, path: '/out' } },
  listTransfers: {},
  resolveConflict: { jobId: 'j1', resolution: 'skip' },
  cancelTransfer: { jobId: 'j1' },
  retryFailed: { jobId: 'j1' },
  dismissTransfer: { jobId: 'j1' },
}

interface Seen {
  readonly method: string
  readonly input: unknown
  readonly caller: unknown
}

function recordingProvider(seen: Seen[]): Readonly<Record<string, unknown>> {
  return new Proxy(
    {},
    {
      get: (_target, method) => async (input: { readonly caller?: unknown }) => {
        seen.push({ method: String(method), input, caller: input.caller })
        return { kind: 'refused', reason: 'unknown-job', detail: 'test' }
      },
    },
  )
}

describe('net-files transfer methods', () => {
  it('are protected and need the caller', () => {
    for (const name of METHODS) {
      const schema = netFilesCapability.methods[name]
      expect(resolveMethodAuth(def, schema), name).toBe('protected')
      expect(schema.caller, name).toBe('required')
    }
  })

  it('reach the provider with the caller the router stamped, never one the session sent', async () => {
    const seen: Seen[] = []
    const router = buildCapRouterForTest('net-files', () => recordingProvider(seen))
    for (const name of METHODS) {
      const result = await invokeProcedure(router, name, makeCtx('user'), {
        ...INPUTS[name],
        caller: { userId: 'someone-else', isAdmin: true },
      })
      expect(result.ok, name).toBe(true)
    }
    expect(seen.map((call) => call.method)).toEqual([...METHODS])
    for (const call of seen) expect(call.caller).toMatchObject({ userId: 'user-user' })
  })

  it('the defaults of the cap fill an omitted policy and page size', async () => {
    const seen: Seen[] = []
    const router = buildCapRouterForTest('net-files', () => recordingProvider(seen))
    await invokeProcedure(router, 'startTransfer', makeCtx('user'), INPUTS.startTransfer)
    await invokeProcedure(router, 'listTransfers', makeCtx('user'), {})
    expect(seen[0]?.input).toMatchObject({ conflictPolicy: 'ask' })
    expect(seen[1]?.input).toMatchObject({ limit: 100 })
  })

  it.each([
    ['no source', 'startTransfer', { ...INPUTS.startTransfer, sources: [] }],
    [
      'more than 100 sources',
      'startTransfer',
      { ...INPUTS.startTransfer, sources: Array.from({ length: 101 }, () => at) },
    ],
    [
      'an unknown policy',
      'startTransfer',
      { ...INPUTS.startTransfer, conflictPolicy: 'overwrite' },
    ],
    [
      'an empty source path',
      'startTransfer',
      { ...INPUTS.startTransfer, sources: [{ ...at, path: '' }] },
    ],
    ['a page of 201', 'listTransfers', { limit: 201 }],
    ['"ask" as an answer', 'resolveConflict', { jobId: 'j1', resolution: 'ask' }],
  ])('refuses %s before the provider hears of it', async (_label, method, input) => {
    const seen: Seen[] = []
    const router = buildCapRouterForTest('net-files', () => recordingProvider(seen))
    const result = await invokeProcedure(router, method, makeCtx('user'), input)
    expect(result.ok).toBe(false)
    expect(seen).toEqual([])
  })

  it('refuses a caller who is not signed in', async () => {
    const seen: Seen[] = []
    const router = buildCapRouterForTest('net-files', () => recordingProvider(seen))
    const result = await invokeProcedure(router, 'listTransfers', makeCtx('anonymous'), {})
    expect(result.ok).toBe(false)
    expect(seen).toEqual([])
  })
})
