/**
 * The provider + model choice of an AI profile: models come from the chosen provider (with the
 * source said), a custom model id is accepted, the starting defaults are named, and nothing is
 * written here - every pick goes to the dialog's draft.
 */
import type { LlmProvider, LlmProviderCatalogEntry } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ProviderWidgetProps } from '../../../pages/system/ai-provider-widgets'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockListModels = vi.fn((_i: { addonId: string; providerId?: string }) =>
  Promise.resolve<unknown>({
    ok: true,
    source: 'live',
    models: [
      { id: 'm-a', label: 'Model A' },
      { id: 'm-think', label: 'Thinker', defaults: { maxTokens: 2048, reasoningEffort: 'off' } },
    ],
  }),
)

const PROVIDERS: LlmProvider[] = [
  {
    id: 'prov-1',
    addonId: 'ai',
    providerType: 'lmstudio',
    name: 'NAS',
    providerConfig: {},
    hasKey: false,
    online: true,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
]
const CATALOG: LlmProviderCatalogEntry[] = [
  {
    type: 'lmstudio',
    label: 'LM Studio',
    iconUrl: '/l.svg',
    wire: 'openai',
    kind: 'openai-compatible',
    cloud: false,
    baseUrlEditable: true,
    keyRequired: false,
    nodeHosted: false,
    connectionSchema: { sections: [] },
    features: { vision: false, tools: false, streaming: true },
    visionEditable: true,
    modelCatalog: 'fetch',
    profileFields: [],
    fallbackModels: [],
  },
]
const EXTRA_PROVIDERS: LlmProvider[] = [
  {
    id: 'prov-m',
    addonId: 'ai',
    providerType: 'managed',
    name: 'Hub llama',
    providerConfig: { nodeId: 'hub' },
    hasKey: false,
    online: false,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
  {
    id: 'prov-o',
    addonId: 'ai',
    providerType: 'odd',
    name: 'Odd',
    providerConfig: {},
    hasKey: false,
    online: true,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
]
const [BASE_ENTRY] = CATALOG as [LlmProviderCatalogEntry]
CATALOG.push(
  {
    ...BASE_ENTRY,
    type: 'managed',
    label: 'Managed',
    providerWidgets: [{ id: 'ai/managed-model', placement: 'model' }],
  },
  {
    ...BASE_ENTRY,
    type: 'odd',
    label: 'Odd co',
    providerWidgets: [{ id: 'ai/not-built', placement: 'model' }],
  },
)
let mockProviders = [...PROVIDERS, ...EXTRA_PROVIDERS]

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown, vars?: Record<string, unknown>) => {
      const template = typeof fallback === 'string' ? fallback : key
      return vars === undefined
        ? template
        : template.replace(/\{\{(\w+)\}\}/g, (w, n: string) => (n in vars ? String(vars[n]) : w))
    },
  }),
}))

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...real,
    useSystem: () => ({
      trpcClient: {
        llm: {
          listProviderCatalog: { query: () => Promise.resolve(CATALOG) },
          listProviders: { query: () => Promise.resolve(mockProviders) },
          listModels: { mutate: mockListModels },
        },
      },
    }),
  }
})

vi.mock('../../../pages/system/ai-provider-widgets', () => ({
  providerWidget: (id: string) =>
    id === 'ai/managed-model'
      ? function Stub({
          providerConfig,
          onProviderConfigChange,
          onModelChange,
        }: ProviderWidgetProps) {
          return (
            <button
              type="button"
              data-testid="stub-managed"
              data-node={String(providerConfig.nodeId ?? '')}
              onClick={() => {
                onProviderConfigChange({
                  ...providerConfig,
                  model: { kind: 'catalog', catalogId: 'c1' },
                })
                onModelChange({ id: 'c1-file', supportsVision: true })
              }}
            >
              pick
            </button>
          )
        }
      : null,
}))

const { ProfileProviderModelWidget, profileProviderModelOwnedKeys, describeDefaults } =
  await import('../ProfileProviderModelWidget')

function renderWidget(values: Record<string, unknown>, onChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ProfileProviderModelWidget
        schema={{ sections: [] }}
        values={values}
        onValuesChange={onChange}
      />
    </QueryClientProvider>,
  )
  return onChange
}

describe('ProfileProviderModelWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockProviders = [...PROVIDERS, ...EXTRA_PROVIDERS]
  })

  it('owns the provider and the model, and leaves the name to the dialog identity', () => {
    expect(profileProviderModelOwnedKeys()).toEqual(['name', 'providerId', 'model'])
  })

  it('lists the models of the chosen provider and says where the list came from', async () => {
    renderWidget({ providerId: 'prov-1', model: 'm-a' })
    await waitFor(() =>
      expect(mockListModels).toHaveBeenCalledWith({ addonId: 'ai', providerId: 'prov-1' }),
    )
    expect(await screen.findByText('Models listed by the provider.')).toBeTruthy()
  })

  it('says the list is the built-in one when the provider could not be asked', async () => {
    mockListModels.mockResolvedValueOnce({ ok: true, source: 'catalog', models: [{ id: 'm-a' }] })
    renderWidget({ providerId: 'prov-1', model: '' })
    expect(await screen.findByText(/Built-in model list/)).toBeTruthy()
  })

  it('shows a refused listing instead of an empty picker', async () => {
    mockListModels.mockResolvedValueOnce({ ok: false, code: 'auth', message: 'Invalid key' })
    renderWidget({ providerId: 'prov-1', model: '' })
    expect(await screen.findByText('Invalid key')).toBeTruthy()
  })

  it('accepts a model id that is in no list, handing it to the draft', async () => {
    const onChange = renderWidget({ providerId: 'prov-1', model: '' })
    await screen.findByText('Models listed by the provider.')
    const input = screen.getByTestId('ai-profile-model').querySelector('input') as HTMLInputElement
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'my-own-model' } })
    fireEvent.click(await screen.findByText(/my-own-model/))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: 'my-own-model' }))
  })

  it('asks for a provider first when none exists', async () => {
    mockProviders = []
    renderWidget({ providerId: '', model: '' })
    expect(await screen.findByText(/Add a provider first/)).toBeTruthy()
    expect(mockListModels).not.toHaveBeenCalled()
  })

  it('names what a model starts from', () => {
    const t = (_k: string, fb: string, v?: Record<string, unknown>): string =>
      fb.replace(/\{\{(\w+)\}\}/g, (w, n: string) => (v !== undefined && n in v ? String(v[n]) : w))
    expect(
      describeDefaults({ id: 'x', defaults: { maxTokens: 2048, reasoningEffort: 'off' } }, t),
    ).toBe('Starts from: max 2048 tokens, reasoning off')
    expect(describeDefaults({ id: 'x' }, t)).toBeNull()
  })
  it('lets a managed runtime draw its own model part, writing the ref and the model back', async () => {
    const onChange = renderWidget({ providerId: 'prov-m', model: '' })
    const stub = await screen.findByTestId('stub-managed')
    expect(stub.getAttribute('data-node')).toBe('hub')
    expect(mockListModels).not.toHaveBeenCalled()
    fireEvent.click(stub)
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ modelRef: { kind: 'catalog', catalogId: 'c1' } }),
    )
    // What the model can do is the hub's to say: the form sends no word of it.
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ model: 'c1-file' }))
    for (const [values] of onChange.mock.calls) expect(values).not.toHaveProperty('supportsVision')
  })

  it('says why the model part is missing when the build does not know its widget', async () => {
    renderWidget({ providerId: 'prov-o', model: '' })
    expect(await screen.findByText(/does not have \(ai\/not-built\)/)).toBeTruthy()
    await waitFor(() =>
      expect(mockListModels).toHaveBeenCalledWith({ addonId: 'ai', providerId: 'prov-o' }),
    )
  })
})
