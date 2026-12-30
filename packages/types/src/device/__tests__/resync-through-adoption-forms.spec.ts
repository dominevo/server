/**
 * The resync provider of an adopted container forwards the forms of its own device to
 * the device-manager, and to no other device (planning#1459).
 */
import { describe, expect, it, vi } from 'vitest'
import { type AdoptionResyncClient, resyncThroughAdoption } from '../resync-through-adoption.js'

function client(): {
  query: ReturnType<typeof vi.fn>
  mutate: ReturnType<typeof vi.fn>
  api: AdoptionResyncClient
} {
  const query = vi.fn(async () => null)
  const mutate = vi.fn(async () => ({
    status: 'refused' as const,
    choice: null,
    refusals: [{ code: 'device-offline' as const }],
    report: null,
    back: null,
    stamp: null,
  }))
  return {
    query,
    mutate,
    api: {
      adoptionResync: { mutate: vi.fn() },
      getDeviceForms: { query },
      setDeviceForm: { mutate },
    },
  }
}

describe('resyncThroughAdoption forms', () => {
  it('forwards getForms and setForm for its own device, refusals included', async () => {
    const { api, query, mutate } = client()
    const provider = resyncThroughAdoption(api, 7)

    await provider.getForms?.({ deviceId: 7 })
    const result = await provider.setForm?.({ deviceId: 7, key: 'ep1', dryRun: true })

    expect(query).toHaveBeenCalledWith({ deviceId: 7 })
    // Said even when there is none: the hub tells this addon from one that drops the stamp.
    expect(mutate).toHaveBeenCalledWith({ deviceId: 7, key: 'ep1', dryRun: true, stamp: null })
    expect(result?.refusals).toEqual([{ code: 'device-offline' }])
  })

  it('forwards the stamp of the preview the operator confirmed', async () => {
    const { api, mutate } = client()
    const provider = resyncThroughAdoption(api, 7)
    await provider.setForm?.({ deviceId: 7, key: 'container', dryRun: false, stamp: 'abc' })
    expect(mutate).toHaveBeenCalledWith({
      deviceId: 7,
      key: 'container',
      dryRun: false,
      stamp: 'abc',
    })
  })

  it('refuses a call for another device', async () => {
    const { api } = client()
    const provider = resyncThroughAdoption(api, 7)
    await expect(provider.getForms?.({ deviceId: 8 })).rejects.toThrow(/mismatch/)
    await expect(provider.setForm?.({ deviceId: 8, key: 'ep1', dryRun: false })).rejects.toThrow(
      /mismatch/,
    )
  })
})
