import { describe, expect, it } from 'vitest'
import { arrSourcesOn } from '../arr-import.js'
import { MediaLibrarySettingsSchema, resolveSources } from '../settings.js'

const connected = {
  seriesArrUrl: 'http://sonarr.example',
  seriesArrKey: 'k1',
  moviesArrUrl: 'http://radarr.example',
  moviesArrKey: 'k2',
}

describe('the arr source switch is separate from the connection', () => {
  it('defaults to enabled: an install with URL and key behaves as before', () => {
    const settings = MediaLibrarySettingsSchema.parse(connected)
    expect(settings.seriesArrSourceEnabled).toBe(true)
    expect(settings.moviesArrSourceEnabled).toBe(true)
    const sources = resolveSources(settings)
    expect(sources.series?.baseUrl).toBe('http://sonarr.example')
    expect(arrSourcesOn(sources)).toEqual(['Sonarr', 'Radarr'])
  })

  it('a disabled source is OFF while URL and key stay readable for an import', () => {
    const settings = MediaLibrarySettingsSchema.parse({
      ...connected,
      seriesArrSourceEnabled: false,
    })
    const sources = resolveSources(settings)
    expect(sources.series).toBeNull()
    expect(sources.seriesConnection?.apiKey).toBe('k1')
    expect(sources.movies).not.toBeNull()
    expect(arrSourcesOn(sources)).toEqual(['Radarr'])
  })

  it('enabled without URL and key is still off and has no connection', () => {
    const sources = resolveSources(MediaLibrarySettingsSchema.parse({ seriesArrUrl: 'http://x' }))
    expect(sources.series).toBeNull()
    expect(sources.seriesConnection).toBeNull()
  })
})
