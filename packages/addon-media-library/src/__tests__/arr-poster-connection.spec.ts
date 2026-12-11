import { describe, expect, it } from 'vitest'
import { MediaLibrarySettingsSchema, posterArrSource, resolveSources } from '../settings.js'

const connected = {
  seriesArrUrl: 'http://sonarr.example',
  seriesArrKey: 'k1',
  moviesArrUrl: 'http://radarr.example',
  moviesArrKey: 'k2',
}

describe('the poster source of an arr item uses the connection, not the harvest switch', () => {
  it('serves posters while the source switch is off', () => {
    const sources = resolveSources(
      MediaLibrarySettingsSchema.parse({
        ...connected,
        seriesArrSourceEnabled: false,
        moviesArrSourceEnabled: false,
      }),
    )
    expect(posterArrSource(sources, 'arr-series')?.apiKey).toBe('k1')
    expect(posterArrSource(sources, 'arr-movies')?.baseUrl).toBe('http://radarr.example')
  })

  it('answers null for a foreign source id or when no connection exists', () => {
    const sources = resolveSources(MediaLibrarySettingsSchema.parse({ seriesArrUrl: 'http://x' }))
    expect(posterArrSource(sources, 'arr-series')).toBeNull()
    expect(posterArrSource(sources, 'folder')).toBeNull()
  })
})
