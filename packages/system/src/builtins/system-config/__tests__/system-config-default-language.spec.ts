import type { AddonContext } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { storeMayAnswer } from '../../../kernel/system-settings-policy.js'
import { SystemConfigAddon } from '../system-config.addon.js'

/**
 * The server-wide default language is `server.defaultLanguage` in the
 * `system-settings` store, edited on System -> Settings. Nothing writes it by itself.
 */

function harness(initial: Record<string, Record<string, unknown>> = {}) {
  const sections = new Map<string, Record<string, unknown>>(Object.entries(initial))
  const setSection = vi.fn(async (name: string, patch: Record<string, unknown>) => {
    sections.set(name, { ...sections.get(name), ...patch })
  })
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  const ctx = {
    id: 'system-config',
    logger,
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => undefined) },
    settings: {
      getSection: async (name: string) => ({ ...sections.get(name) }),
      setSection,
      readAddonStore: async () => ({}),
      writeAddonStore: async () => undefined,
    },
  } as unknown as AddonContext
  return { ctx, sections, setSection }
}

async function started(initial: Record<string, Record<string, unknown>> = {}) {
  const h = harness(initial)
  const addon = new SystemConfigAddon()
  await addon.initialize(h.ctx)
  return { ...h, addon }
}

function fieldValue(form: unknown, key: string): unknown {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = walk(child)
        if (found !== undefined) return found
      }
      return undefined
    }
    if (node !== null && typeof node === 'object') {
      if (Reflect.get(node, 'key') === key && 'value' in node) return Reflect.get(node, 'value')
      for (const child of Object.values(node)) {
        const found = walk(child)
        if (found !== undefined) return found
      }
    }
    return undefined
  }
  return walk(form)
}

describe('System -> Settings: default language', () => {
  it('is drawn in the server section with the shipped default, not in the sign-in section', async () => {
    const { addon } = await started()
    const form = await addon.getBootstrapForm()
    expect(fieldValue(form, 'defaultLanguage')).toBe('en')
    const owner = form.sections.find((s) =>
      JSON.stringify(s.fields).includes('"key":"defaultLanguage"'),
    )
    expect(owner?.id).toBe('system-config-server')
    await addon.shutdown()
  })

  it('reads back a stored language', async () => {
    const { addon } = await started({ server: { defaultLanguage: 'it' } })
    expect(fieldValue(await addon.getBootstrapForm(), 'defaultLanguage')).toBe('it')
    await addon.shutdown()
  })

  it('saves a shipped locale into the server section', async () => {
    const { addon, sections } = await started()
    await addon.saveBootstrapForm({ defaultLanguage: 'it' })
    expect(sections.get('server')).toEqual({ defaultLanguage: 'it' })
    await addon.shutdown()
  })

  it('saves any content language, not only the UI locales', async () => {
    for (const language of ['de', 'ja']) {
      const { addon, sections } = await started()
      await addon.saveBootstrapForm({ defaultLanguage: language })
      expect(sections.get('server')).toEqual({ defaultLanguage: language })
      await addon.shutdown()
    }
  })

  it('offers every content language, labelled by its native name', async () => {
    const { addon } = await started()
    const form = await addon.getBootstrapForm()
    const field = form.sections
      .flatMap((s) => s.fields)
      .find((f) => Reflect.get(f, 'key') === 'defaultLanguage')
    const options: unknown = field === undefined ? undefined : Reflect.get(field, 'options')
    expect(options).toContainEqual({ value: 'ja', label: '日本語' })
    expect(options).toContainEqual({ value: 'de', label: 'Deutsch' })
    await addon.shutdown()
  })

  it('refuses a language that is not a content language, writing nothing', async () => {
    const { addon, setSection } = await started()
    await expect(addon.saveBootstrapForm({ defaultLanguage: 'xx' })).rejects.toThrow(
      /default language/,
    )
    expect(setSection).not.toHaveBeenCalled()
    await addon.shutdown()
  })

  it('the untouched default on a hub that never chose one writes nothing', async () => {
    const { addon, setSection } = await started()
    await addon.saveBootstrapForm({ defaultLanguage: 'en' })
    expect(setSection).not.toHaveBeenCalled()
    await addon.shutdown()
  })

  it('the settings store may answer it', () => {
    expect(storeMayAnswer('server.defaultLanguage')).toBe(true)
  })
})
