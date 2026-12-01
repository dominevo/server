import { describe, expect, it } from 'vitest'
import type { ConfigUISchema } from '@dominevo/types'
import { buildSettingsIndex, type SettingsIndexSources } from '../settings-index.js'

const BOOTSTRAP: ConfigUISchema = {
  sections: [
    {
      id: 'server',
      title: 'Server',
      titleKey: 'system:server.title',
      fields: [
        {
          type: 'text',
          key: 'server.name',
          label: 'Server name',
          description: 'Shown in the header',
        },
        { type: 'separator', key: 'sep' },
      ],
    },
  ],
}

const SCOPED: ConfigUISchema = {
  sections: [
    {
      id: 'faces',
      title: 'Faces',
      fields: [
        {
          type: 'group',
          key: 'g',
          label: 'Group',
          fields: [{ type: 'number', key: 'minScore', label: 'Minimum score', labelKey: 'x:min' }],
        },
      ],
    },
  ],
}

function sources(overrides: Partial<SettingsIndexSources> = {}): SettingsIndexSources {
  return {
    readBootstrapForm: async () => BOOTSTRAP,
    listAddonIds: () => ['orchestrator'],
    listScoped: async () => [{ cap: 'orchestrator-settings', scope: 'cluster' }],
    getScoped: async () => SCOPED,
    ...overrides,
  }
}

describe('buildSettingsIndex', () => {
  it('covers the bootstrap form and the scoped settings, sections and fields', async () => {
    const { entries, errors } = await buildSettingsIndex(sources())
    expect(errors).toEqual([])
    const ids = entries.map((e) => `${e.addonId}/${e.sectionId}/${e.fieldKey ?? '-'}`)
    expect(ids).toEqual([
      'system-config/server/-',
      'system-config/server/server.name',
      'orchestrator/faces/-',
      'orchestrator/faces/minScore',
    ])
    const field = entries.find((e) => e.fieldKey === 'minScore')
    expect(field).toMatchObject({
      cap: 'orchestrator-settings',
      scope: 'cluster',
      labelKey: 'x:min',
      section: { title: 'Faces' },
    })
    expect(entries[0]).toMatchObject({ label: 'Server', labelKey: 'system:server.title' })
  })

  it('reports a failing source instead of dropping it silently', async () => {
    const { entries, errors } = await buildSettingsIndex(
      sources({
        readBootstrapForm: async () => {
          throw new Error('keychain locked')
        },
        listAddonIds: () => ['a', 'b', 'c'],
        listScoped: async (addonId) => {
          if (addonId === 'b') return null
          if (addonId === 'c') throw new Error('boom')
          return [{ cap: 'x', scope: 'cluster' }]
        },
      }),
    )
    expect(errors).toEqual([
      { source: 'system-config/bootstrap', reason: 'keychain locked' },
      { source: 'b', reason: 'did not answer' },
      { source: 'c', reason: 'boom' },
    ])
    expect(entries.every((e) => e.addonId === 'a')).toBe(true)
    expect(entries.length).toBeGreaterThan(0)
  })

  it('reports one failing schema but keeps the addon other schemas', async () => {
    const { entries, errors } = await buildSettingsIndex(
      sources({
        listScoped: async () => [
          { cap: 'ok', scope: 'cluster' },
          { cap: 'bad', scope: 'cluster' },
        ],
        getScoped: async (_a, cap) => {
          if (cap === 'bad') throw new Error('schema failed')
          return SCOPED
        },
      }),
    )
    expect(errors).toEqual([{ source: 'orchestrator/bad/cluster', reason: 'schema failed' }])
    expect(entries.some((e) => e.cap === 'ok')).toBe(true)
  })
})
