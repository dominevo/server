import { afterEach, describe, expect, it, vi } from 'vitest'
import { BaseAddon, hydrateSchema } from '@dominevo/types'
import MediaLibraryAddon from '../media-library.addon.js'
import { MEDIA_LIBRARY_CLUSTER_SCHEMA } from '../settings.js'

afterEach(() => vi.restoreAllMocks())

const valueOf = (
  form: Awaited<ReturnType<MediaLibraryAddon['getScopedSettings']>>,
  key: string,
): unknown =>
  form?.sections
    .flatMap((section) => section.fields)
    .flatMap((field) => ('key' in field && field.key === key ? [field] : []))
    .map((field) => ('value' in field ? field.value : undefined))[0]

describe('the settings as the addon serves and stores them', () => {
  it('serves a stored interval as the text of its option', async () => {
    vi.spyOn(BaseAddon.prototype, 'getScopedSettings').mockResolvedValue(
      hydrateSchema(MEDIA_LIBRARY_CLUSTER_SCHEMA, { rescanMinutes: 30 }),
    )
    const form = await new MediaLibraryAddon().getScopedSettings('cluster', 'media-library')
    expect(valueOf(form, 'rescanMinutes')).toBe('30')
  })

  it('serves nothing where there is no form', async () => {
    vi.spyOn(BaseAddon.prototype, 'getScopedSettings').mockResolvedValue(null)
    await expect(new MediaLibraryAddon().getScopedSettings('node', 'media-library')).resolves.toBe(
      null,
    )
  })

  it('stores an interval picked from the list as a number', async () => {
    const write = vi.spyOn(BaseAddon.prototype, 'updateScopedSettings').mockResolvedValue()
    await new MediaLibraryAddon().updateScopedSettings('cluster', 'media-library', {
      rescanMinutes: '30',
      readyGroupWindowMin: '15',
      streamingRegion: '12',
    })
    expect(write).toHaveBeenCalledWith(
      'cluster',
      'media-library',
      { rescanMinutes: 30, readyGroupWindowMin: 15, streamingRegion: '12' },
      undefined,
    )
  })

  it('leaves what is no number to the schema', async () => {
    const write = vi.spyOn(BaseAddon.prototype, 'updateScopedSettings').mockResolvedValue()
    await new MediaLibraryAddon().updateScopedSettings('cluster', 'media-library', {
      rescanMinutes: '',
    })
    expect(write.mock.calls[0]?.[2]).toEqual({ rescanMinutes: '' })
  })
})
