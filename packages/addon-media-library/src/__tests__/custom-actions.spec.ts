import { describe, expect, it } from 'vitest'
import { mediaLibraryActions } from '../custom-actions.js'

describe('media-library custom actions', () => {
  // A settings `addon-action-button` sends its resolved params object; with no params that is `{}`.
  it.each([
    'plexImportPreview',
    'plexImportRun',
    'plexImportStatus',
    'arrImportPreview',
    'arrImportRun',
    'arrImportStatus',
    'arrFollowImportPreview',
    'arrFollowImportRun',
    'arrFollowImportStatus',
  ] as const)('%s accepts the {} a settings button sends', (name) => {
    expect(mediaLibraryActions[name].input.safeParse({}).success).toBe(true)
  })

  it.each([
    'arrFollowImportPreview',
    'arrFollowImportRun',
    'arrFollowImportStatus',
  ] as const)('%s is admin only', (name) => {
    expect(mediaLibraryActions[name].auth).toBe('admin')
  })
})
