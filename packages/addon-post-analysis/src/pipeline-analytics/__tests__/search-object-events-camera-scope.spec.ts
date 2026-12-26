/**
 * A search over every camera ranks the caller's cameras only (planning#1644), and does so in the
 * vector store: cut after the ranking, the limit would be spent on rows the caller never sees.
 *
 * Disarm: drop `deviceIds` from the `searchByVector` call of `searchObjectEvents`.
 */
import type { CapCaller } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type PipelineAnalyticsAddon from '../index.js'
import { ObjectEmbeddingStore } from '../store/object-embedding-store.js'
import { bootPipelineAnalytics } from './boot-pipeline-analytics.js'

vi.mock('../cluster-model-pin.js', async (original) => ({
  ...(await original<typeof import('../cluster-model-pin.js')>()),
  resolveClusterModelPin: async () => 'siglip2-b16-224',
}))
vi.mock('../clip-space-plan.js', async (original) => ({
  ...(await original<typeof import('../clip-space-plan.js')>()),
  encodeClipQuery: async () => new Float32Array([1, 0]),
}))

describe('pipelineAnalytics.searchObjectEvents — the cameras it ranks', () => {
  let addon: PipelineAnalyticsAddon | undefined
  afterEach(async () => {
    vi.restoreAllMocks()
    if (addon) await addon.shutdown()
    addon = undefined
  })

  it('a caller’s own cameras, none without a list, every one for an administrator and the system', async () => {
    const ranked: (readonly number[] | undefined)[] = []
    vi.spyOn(ObjectEmbeddingStore.prototype, 'searchByVector').mockImplementation(async (input) => {
      ranked.push(input.deviceIds)
      return { hits: [], truncated: false, scanned: 0, effectiveTopK: 0 }
    })
    const booted = await bootPipelineAnalytics()
    addon = booted
    const search = (caller?: CapCaller) =>
      booted.searchObjectEvents({ text: 'red car', limit: 5, caller })
    await search({ userId: 'ann', isAdmin: false, viewableDevices: [31] })
    await search({ userId: 'ann', isAdmin: false })
    await search({ userId: 'root', isAdmin: true })
    await search()
    expect(ranked).toEqual([[31], [], undefined, undefined])
  })
})
