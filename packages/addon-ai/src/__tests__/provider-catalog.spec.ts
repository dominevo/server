/**
 * planning#880 - the provider catalog: one entry per type, a brand icon that exists on disk, the
 * per-model starting defaults (a local reasoning model does not return an empty reply), and the
 * live-listing decoration that never overwrites what the endpoint reported.
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  catalogEntryOf,
  defaultsForModel,
  providerCatalog,
  withModelDefaults,
} from '../catalog/provider-catalog.js'
import { PROVIDER_TYPES, providerTypeOf } from '../catalog/provider-types.js'

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'providers')

function spec(type: string) {
  const found = providerTypeOf(type)
  if (found === null) throw new Error(`no provider type ${type}`)
  return found
}

describe('provider catalog', () => {
  it('has one entry per type, unique, each with an icon file that ships in the package', () => {
    const entries = providerCatalog()
    expect(entries.map((e) => e.type)).toEqual(PROVIDER_TYPES.map((t) => t.type))
    expect(new Set(entries.map((e) => e.type)).size).toBe(entries.length)
    for (const entry of entries) {
      const file = entry.iconUrl.split('/').pop() ?? ''
      expect(entry.iconUrl).toMatch(/^\/api\/addon-assets\/ai\/assets\/providers\/[a-z-]+\.svg$/)
      expect(existsSync(join(ASSETS, file))).toBe(true)
    }
    expect(existsSync(join(ASSETS, 'NOTICE.md'))).toBe(true)
  })

  it('a cloud type names its endpoint and needs a key; a local server needs neither forced', () => {
    const anthropic = catalogEntryOf(spec('anthropic'))
    expect(anthropic).toMatchObject({ cloud: true, keyRequired: true, wire: 'anthropic' })
    expect(anthropic.defaultBaseUrl).toBeDefined()
    const lmstudio = catalogEntryOf(spec('lmstudio'))
    expect(lmstudio).toMatchObject({ cloud: false, keyRequired: false })
    expect(lmstudio.fallbackModels).toBeDefined()
  })

  it('node-hosted types are marked, and carry no HTTP connection schema fields', () => {
    const managed = catalogEntryOf(spec('managed-local'))
    expect(managed.nodeHosted).toBe(true)
    const keys = managed.connectionSchema.sections.flatMap((s) => s.fields.map((f) => f.key))
    expect(keys).not.toContain('apiKey')
  })
})

describe('defaultsForModel', () => {
  it('a model the catalog knows takes its own row', () => {
    const known = spec('openai').models[0]
    if (known === undefined) throw new Error('openai has no catalog model')
    const defaults = defaultsForModel(spec('openai'), known.id)
    if (known.maxTokens !== undefined) expect(defaults.maxTokens).toBe(known.maxTokens)
  })

  it.each([
    'qwen3.5-4b',
    'inkling-2-mini',
    'deepseek-r1-distill',
  ])('a local reasoning model (%s) starts with thinking off and room for the answer', (id) => {
    expect(defaultsForModel(spec('lmstudio'), id)).toEqual({
      reasoningEffort: 'off',
      maxTokens: 2048,
    })
  })

  it('a local model that does not think, and a cloud model nothing is known of, start from nothing', () => {
    expect(defaultsForModel(spec('lmstudio'), 'llama-3.2-3b')).toEqual({})
    expect(defaultsForModel(spec('anthropic'), 'qwen3-made-up')).toEqual({})
  })

  it('what the server reported wins over the id', () => {
    expect(defaultsForModel(spec('lmstudio'), 'qwen3.5-4b', false)).toEqual({})
    expect(defaultsForModel(spec('lmstudio'), 'plain-model', true)).toMatchObject({
      reasoningEffort: 'off',
    })
  })
})

describe('withModelDefaults', () => {
  it('attaches the defaults, keeps a reported context length, and never overwrites existing ones', () => {
    const decorated = withModelDefaults(spec('lmstudio'), { id: 'qwen3.5-4b', contextLength: 8192 })
    expect(decorated.defaults).toEqual({
      reasoningEffort: 'off',
      maxTokens: 2048,
      contextLength: 8192,
    })
    const own = { id: 'qwen3.5-4b', defaults: { maxTokens: 99 } }
    expect(withModelDefaults(spec('lmstudio'), own)).toBe(own)
  })

  it('a model with nothing to add is returned untouched', () => {
    const plain = { id: 'llama-3.2-3b' }
    expect(withModelDefaults(spec('lmstudio'), plain)).toBe(plain)
  })
})
