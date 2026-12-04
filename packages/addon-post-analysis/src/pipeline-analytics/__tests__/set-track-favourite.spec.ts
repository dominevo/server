/**
 * `setTrackFavourite` is the one track write open to a non-admin: it must carry
 * ONLY the `favourited` flag into the shared flags body, so nothing else (debug,
 * markForTrain, the note) can move through it. `setTrackFlags` itself is role admin.
 */
import { pipelineAnalyticsCapability } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import PipelineAnalyticsAddon from '../index.js'

describe('setTrackFavourite', () => {
  it('writes only the favourited flag through the shared flags body', async () => {
    const setTrackFlags = vi.fn(async () => ({
      trackId: 't1',
      markForTrain: false,
      debug: false,
      favourited: true,
      retrainStatus: 'none',
      debugNote: '',
    }))
    await PipelineAnalyticsAddon.prototype.setTrackFavourite.call(
      { setTrackFlags },
      { deviceId: 7, trackId: 't1', favourited: true },
    )
    expect(setTrackFlags).toHaveBeenCalledWith({
      deviceId: 7,
      trackId: 't1',
      flags: { favourited: true },
    })
  })

  it('is open to a device-scoped person while setTrackFlags stays admin', () => {
    const methods = pipelineAnalyticsCapability.methods
    expect(methods.setTrackFavourite.role).toBeUndefined()
    expect(methods.setTrackFlags.role).toBe('admin')
  })
})
