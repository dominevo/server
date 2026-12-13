/**
 * An adoption job is a page-local progress indicator (planning#1205): it lives in the engine's
 * own memory, is listed and cancelled through `adoptionListJobs` / `adoptionCancelJob`, and never
 * registers in the central `jobs` ledger nor offers a `job-source` provider.
 */
import type { DiscoveredChildDevice, ICapabilityRegistry } from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { setup } from './device-manager-harness.js'

const ids = { addonId: 'provider-fuel', integrationId: 'int_1' }

class Source {
  private next = 300
  async listCandidates(): Promise<{ candidates: DiscoveredChildDevice[] }> {
    return {
      candidates: ['a', 'b'].map((id) => ({
        childNativeId: id,
        name: id,
        type: DeviceType.Sensor,
        status: 'online',
        metadata: {},
        alreadyAdopted: false,
        adoptedDeviceId: null,
      })),
    }
  }
  async adopt(input: { childNativeIds: readonly string[] }) {
    const id = input.childNativeIds[0] ?? ''
    return { adopted: [{ childNativeId: id, parentDeviceId: this.next++, accessoryDeviceIds: [] }] }
  }
}

function registryServing(source: Source): ICapabilityRegistry {
  const registry = {
    waitForProvider: async () => source,
    unregisterAllNativeForDevice: vi.fn(),
    setStatusOverlay: vi.fn(),
  }
  return registry as unknown as ICapabilityRegistry
}

describe('adoption jobs do not use the jobs ledger', () => {
  it('runs a job to completion, visible through adoptionListJobs, with no ledger call', async () => {
    const h = await setup({ capabilityRegistry: registryServing(new Source()) })
    const { jobId } = await h.provider.adoptionStartJob({
      ...ids,
      childNativeIds: ['a', 'b'],
      caller: { userId: 'alice', isAdmin: true },
    })
    await expect
      .poll(
        async () => (await h.provider.adoptionListJobs(ids)).find((j) => j.jobId === jobId)?.state,
      )
      .toBe('done')
    const job = (await h.provider.adoptionListJobs(ids)).find((j) => j.jobId === jobId)
    expect(job?.adopted).toBe(2)
    expect(h.jobsLedgerCalls).toEqual([])
  })

  it('offers no job-source provider', async () => {
    const h = await setup({})
    expect(h.capabilityNames).not.toContain('job-source')
  })
})
