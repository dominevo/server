import type { ConfigField } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  MEDIA_LIBRARY_CLUSTER_SCHEMA,
  MediaLibrarySettingsSchema,
  resolveSources,
} from '../settings'

const NODE_PATH_KEYS = ['folderRoots', 'videoRoots', 'seriesPathTo', 'moviesPathTo', 'plexPathTo']

function allFields(): ConfigField[] {
  return MEDIA_LIBRARY_CLUSTER_SCHEMA.sections.flatMap((section) => section.fields)
}

describe('media-library folder settings are node-path fields', () => {
  it('declares the five folder fields as node-path on the hub', () => {
    const fields = allFields()
    for (const key of NODE_PATH_KEYS) {
      const field = fields.find((f) => f.key === key)
      expect(field?.type, key).toBe('node-path')
    }
    const lists = fields.filter((f) => f.type === 'node-path' && f.list)
    expect(lists.map((f) => f.key).sort()).toEqual(['folderRoots', 'videoRoots'])
    for (const f of lists) {
      expect(f.type === 'node-path' && f.listStorage).toBe('lines')
      expect(f.type === 'node-path' && f.node).toEqual({ kind: 'hub' })
    }
  })

  it('reads a stored blob back to the same sources (a path with a space, a trailing newline)', () => {
    const stored = {
      folderRoots: '/mnt/My Media/tv\n\n/mnt/movies\n',
      videoRoots: '/mnt/home videos\n',
      seriesPathTo: '/mnt/My Media/tv ',
      seriesArrUrl: 'http://sonarr.example.com:8989',
      seriesArrKey: 'k',
    }
    const resolved = resolveSources(MediaLibrarySettingsSchema.parse(stored))
    expect(resolved.folderRoots).toEqual(['/mnt/My Media/tv', '/mnt/movies'])
    expect(resolved.videoRoots).toEqual(['/mnt/home videos'])
    expect(resolved.seriesConnection?.pathTo).toBe('/mnt/My Media/tv')
  })
})
