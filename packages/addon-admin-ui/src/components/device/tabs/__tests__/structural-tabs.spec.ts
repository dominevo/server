import { describe, expect, it } from 'vitest'
import { structuralTabsFor } from '../structural-tabs'

describe('structural tabs — Customize (D676 ruling 1)', () => {
  it('an admin sees Customize on every device type, right after Config', () => {
    expect(structuralTabsFor('sensor', true, true).map((t) => t.id)).toEqual([
      'overview',
      'config',
      'customize',
      'history',
      'diagnostics',
    ])
    expect(structuralTabsFor('camera', true, true).map((t) => t.id)).toEqual([
      'overview',
      'config',
      'customize',
      'detection-pipeline',
      'diagnostics',
    ])
  })
  it('a non-admin never sees it — every coreBlocks method is admin', () => {
    expect(structuralTabsFor('pet-feeder', false, true).map((t) => t.id)).toEqual([
      'overview',
      'config',
      'history',
      'diagnostics',
    ])
    expect(structuralTabsFor('camera', false, true).map((t) => t.id)).toEqual([
      'overview',
      'config',
      'detection-pipeline',
      'diagnostics',
    ])
  })
})

describe('structural tabs — History (D899)', () => {
  it('every real non-camera device with recorded series has a History tab, for admins and viewers alike', () => {
    expect(structuralTabsFor('climate', false, true).map((t) => t.id)).toContain('history')
    expect(structuralTabsFor('dishwasher', true, true).map((t) => t.id)).toContain('history')
  })
  it('a camera has none — its card embeds the history under the scene', () => {
    expect(structuralTabsFor('camera', true, true).map((t) => t.id)).not.toContain('history')
    expect(structuralTabsFor('camera', false, true).map((t) => t.id)).not.toContain('history')
  })
  it('a container has none — device-history does not record it', () => {
    expect(structuralTabsFor('container', true, true).map((t) => t.id)).not.toContain('history')
  })
  it('a device with no recorded series has none — an empty tab is not offered', () => {
    expect(structuralTabsFor('gateway', true, false).map((t) => t.id)).not.toContain('history')
    expect(structuralTabsFor('sensor', false, false).map((t) => t.id)).toEqual([
      'overview',
      'config',
      'diagnostics',
    ])
  })
})

describe('structural tabs — Diagnostics (planning#959)', () => {
  it('is the LAST tab of every device type, for admins and viewers alike', () => {
    for (const type of ['camera', 'sensor', 'container', 'gateway']) {
      for (const isAdmin of [true, false]) {
        for (const hasHistory of [true, false]) {
          const ids = structuralTabsFor(type, isAdmin, hasHistory).map((t) => t.id)
          expect(ids[ids.length - 1]).toBe('diagnostics')
        }
      }
    }
  })
  it('the default tab stays Overview, the first one', () => {
    expect(structuralTabsFor('camera', true, true)[0]?.id).toBe('overview')
  })
})
