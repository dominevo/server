/**
 * "Update all": the hub starts one bulk job; an agent converges one package at
 * a time, serially, because the job engine is hub-local.
 */
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const startJob = vi.fn().mockResolvedValue({ jobId: 'j1' })
const order: string[] = []
const updateAsync = vi.fn(async (vars: { name: string }) => {
  order.push(`start:${vars.name}`)
  await Promise.resolve()
  order.push(`end:${vars.name}`)
  return { success: true }
})

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useAddonsListUpdates: () => ({
      data: [
        { name: 'p1', currentVersion: '1', latestVersion: '2', isSystem: false },
        { name: 'p2', currentVersion: '1', latestVersion: '3', isSystem: false },
        { name: 'sys', currentVersion: '1', latestVersion: '2', isSystem: true },
        {
          name: 'held',
          currentVersion: '1',
          latestVersion: '2',
          isSystem: false,
          blockedBy: [{ kind: 'server-too-old', required: '9' }],
        },
      ],
    }),
    useAddonsStartJob: () => ({ mutateAsync: startJob, isPending: false }),
    useAddonsUpdatePackage: () => ({ mutate: vi.fn(), mutateAsync: updateAsync, isPending: false }),
    useAddonsGetLastRestart: () => ({ data: null }),
    useAddonsListJobs: () => ({ data: [] }),
    useEventStreamMap: () => ({ map: new Map(), values: [] }),
  }
})

vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }
})

import { useAddonUpdates } from '../useAddonUpdates'

beforeEach(() => {
  startJob.mockClear()
  updateAsync.mockClear()
  order.length = 0
})

describe('useAddonUpdates — updateAll', () => {
  it('an agent updates one package at a time, skipping system and held-back ones', async () => {
    const { result } = renderHook(() => useAddonUpdates({ id: 'agent-1', isHub: false }))
    await result.current.updateAll()
    expect(startJob).not.toHaveBeenCalled()
    expect(updateAsync).toHaveBeenCalledTimes(2)
    expect(updateAsync).toHaveBeenNthCalledWith(1, { name: 'p1', version: '2', nodeId: 'agent-1' })
    expect(order).toEqual(['start:p1', 'end:p1', 'start:p2', 'end:p2'])
  })

  it('the hub starts one bulk job instead', async () => {
    const { result } = renderHook(() => useAddonUpdates({ id: 'hub', isHub: true }))
    await result.current.updateAll()
    expect(updateAsync).not.toHaveBeenCalled()
    expect(startJob).toHaveBeenCalledWith({
      kind: 'update',
      targets: [
        { name: 'p1', version: '2' },
        { name: 'p2', version: '3' },
      ],
      nodeIds: ['hub'],
    })
  })
})
