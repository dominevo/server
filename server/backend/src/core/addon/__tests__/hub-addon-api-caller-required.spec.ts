/**
 * planning#1148 — the hub's `ctx.api` clients (one per in-process addon, and the anonymous one)
 * refuse a `caller: 'required'` method called without a caller, by name, before the co-located
 * provider runs. Over a REAL `CapabilityRegistry`.
 */
import { describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry } from '@dominevo/server/system'
import { mediaLibraryCapability, type AddonApi, type IScopedLogger } from '@dominevo/types'
import { createHubApi } from '../hub-addon-api.js'

function logger(): IScopedLogger {
  return {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  }
}

function setup(callerAddonId: string | undefined) {
  const registry = new CapabilityRegistry(logger())
  registry.ready()
  registry.declareCapability(mediaLibraryCapability)
  const getItem = vi.fn(() => null)
  registry.registerProvider('media-library', 'media-library', { getItem })
  const guardLog = logger()
  const api: AddonApi = createHubApi({ registry, callerAddonId, links: [], logger: guardLog })
  return { api, getItem, guardLog }
}

describe('createHubApi caller-required guard', () => {
  it.each([
    ['series-scraper', 'series-scraper'],
    [undefined, 'hub'],
  ])('refuses getItem without a caller (caller %s) naming %s', async (callerAddonId, named) => {
    const { api, getItem, guardLog } = setup(callerAddonId)
    await expect(api.mediaLibrary.getItem.query({ itemId: 'x' })).rejects.toThrow(
      `method media-library.getItem needs a user session; it was called without a caller from addon ${named}`,
    )
    expect(getItem).not.toHaveBeenCalled()
    expect(guardLog.warn).toHaveBeenCalledWith(
      expect.stringContaining('media-library.getItem'),
      expect.objectContaining({ tags: { addonId: named } }),
    )
  })
})
