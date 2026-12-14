import { describe, expect, it } from 'vitest'
import { integrationAddonOptions } from '../devices-integration-options'

const types = [
  { addonId: 'provider-reolink', name: 'Reolink' },
  { addonId: 'provider-hikvision', name: 'Hikvision' },
]

describe('integrationAddonOptions', () => {
  it('lists ONE entry per addon with its generic name, however many instances it has', () => {
    const instances: Array<{ addonId: string; name: string }> = [
      { addonId: 'provider-reolink', name: 'Casa' },
      { addonId: 'provider-reolink', name: 'Homehub' },
      { addonId: 'provider-hikvision', name: 'Garage' },
    ]
    expect(integrationAddonOptions(instances, types)).toEqual([
      { id: 'provider-hikvision', name: 'Hikvision' },
      { id: 'provider-reolink', name: 'Reolink' },
    ])
  })

  it('never offers an instance name', () => {
    const instances: Array<{ addonId: string; name: string }> = [
      { addonId: 'provider-reolink', name: 'Casa' },
    ]
    const options = integrationAddonOptions(instances, types)
    expect(options.map((o) => o.name)).not.toContain('Casa')
  })

  it('names an addon the catalogue does not know by its id', () => {
    expect(integrationAddonOptions([{ addonId: 'provider-gone' }], types)).toEqual([
      { id: 'provider-gone', name: 'provider-gone' },
    ])
  })

  it('offers nothing before any integration exists', () => {
    expect(integrationAddonOptions([], types)).toEqual([])
  })
})
