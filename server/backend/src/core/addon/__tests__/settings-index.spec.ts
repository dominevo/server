import { describe, expect, it, vi } from 'vitest'
import type { ConfigUISchema, ConfigUISchemaWithValues, IScopedLogger } from '@dominevo/types'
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

function recordingLogger(): {
  readonly logger: IScopedLogger
  readonly warn: ReturnType<typeof vi.fn>
} {
  const warn = vi.fn()
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, warn }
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
    const { entries, errors } = await buildSettingsIndex(sources(), recordingLogger().logger)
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

  it('reports a failing source instead of dropping it silently, and logs one warning each', async () => {
    const { logger, warn } = recordingLogger()
    const { entries, errors } = await buildSettingsIndex(
      sources({
        readBootstrapForm: async () => {
          throw new Error('keychain locked')
        },
        listAddonIds: () => ['a', 'c'],
        listScoped: async (addonId) => {
          if (addonId === 'c') throw new Error('boom')
          return [{ cap: 'x', scope: 'cluster' }]
        },
      }),
      logger,
    )
    expect(errors).toEqual([
      { source: 'system-config/bootstrap', reason: 'keychain locked' },
      { source: 'c', reason: 'boom' },
    ])
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls[1]?.[0]).toContain('c')
    expect(warn.mock.calls[1]?.[0]).toContain('boom')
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
      recordingLogger().logger,
    )
    expect(errors).toEqual([{ source: 'orchestrator/bad/cluster', reason: 'schema failed' }])
    expect(entries.some((e) => e.cap === 'ok')).toBe(true)
  })

  it('treats an addon with no scoped settings (null) as declaring nothing, not as a failure', async () => {
    const { logger, warn } = recordingLogger()
    const { entries, errors } = await buildSettingsIndex(
      sources({ listAddonIds: () => ['no-method'], listScoped: async () => null }),
      logger,
    )
    expect(errors).toEqual([])
    expect(warn).not.toHaveBeenCalled()
    expect(entries.every((e) => e.addonId === 'system-config')).toBe(true)
  })

  it('never carries a secret value or a secret:// marker into the index', async () => {
    const form: ConfigUISchemaWithValues = {
      sections: [
        {
          id: 'auth',
          title: 'Credentials',
          fields: [
            {
              type: 'password',
              key: 'apiKey',
              label: 'API key',
              value: 'hunter2-plain',
            },
            { type: 'text', key: 'token', label: 'Token', value: 'secret://keychain/addon/token' },
          ],
        },
      ],
    }
    const { entries } = await buildSettingsIndex(
      sources({ readBootstrapForm: async () => form }),
      recordingLogger().logger,
    )
    const out = JSON.stringify(entries)
    expect(out).toContain('API key')
    expect(out).not.toContain('hunter2-plain')
    expect(out).not.toContain('secret://')
  })
})
