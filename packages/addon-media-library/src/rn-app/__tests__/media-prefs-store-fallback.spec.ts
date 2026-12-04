import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('@react-native-async-storage/async-storage')
  vi.resetModules()
})

describe('media prefs without the native storage module', () => {
  it('still loads, hydrates the defaults and keeps changes in memory', async () => {
    vi.resetModules()
    vi.doMock('@react-native-async-storage/async-storage', () => {
      throw new Error('native module missing')
    })
    const { useMediaPrefsStore, DEFAULT_MEDIA_PREFS } = await import('../media-prefs-store.js')
    await useMediaPrefsStore.getState().hydrate()
    expect(useMediaPrefsStore.getState().hydrated).toBe(true)
    expect(useMediaPrefsStore.getState().autoplayNext).toBe(DEFAULT_MEDIA_PREFS.autoplayNext)
    useMediaPrefsStore.getState().setAutoplayNext(!DEFAULT_MEDIA_PREFS.autoplayNext)
    expect(useMediaPrefsStore.getState().autoplayNext).toBe(!DEFAULT_MEDIA_PREFS.autoplayNext)
  })
})
