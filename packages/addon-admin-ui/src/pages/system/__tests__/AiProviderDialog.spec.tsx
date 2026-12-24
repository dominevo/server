/**
 * The provider dialog's write: the key is sent only when the operator typed one (an empty key keeps
 * the stored one), a stored key never shows as the wire's redaction marker, a connection widget the
 * build lacks is said, and a provider's own widget (the Mac picker) writes into the draft.
 */
import type { LlmProvider, LlmProviderCatalogEntry } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderWidgetProps } from '../ai-provider-widgets'

const mockSave = vi.fn((_i: Record<string, unknown>) => Promise.resolve({}))
const mockTest = vi.fn((_i: unknown) =>
  Promise.resolve<unknown>({ ok: true, models: [], source: 'live' }),
)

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
        llm: { saveProvider: { mutate: mockSave }, testProvider: { mutate: mockTest } },
      },
    }),
  }
})

vi.mock('../ai-provider-widgets', () => ({
  providerWidget: (id: string) =>
    id === 'ai/apple-node'
      ? function Stub({ providerConfig, onProviderConfigChange }: ProviderWidgetProps) {
          return (
            <button
              type="button"
              data-testid="stub-apple"
              onClick={() => onProviderConfigChange({ ...providerConfig, nodeId: 'mac-1' })}
            >
              pick mac
            </button>
          )
        }
      : null,
}))

const BASE: Omit<LlmProviderCatalogEntry, 'type' | 'label' | 'iconUrl' | 'cloud'> = {
  wire: 'openai',
  kind: 'openai',
  baseUrlEditable: false,
  keyRequired: true,
  nodeHosted: false,
  connectionSchema: {
    sections: [
      {
        id: 'c',
        title: 'Connection',
        fields: [{ type: 'password', key: 'apiKey', label: 'API key' }],
      },
    ],
  },
  features: { vision: false, tools: false, streaming: true },
  visionEditable: true,
  modelCatalog: 'fetch',
  profileFields: [],
  fallbackModels: [],
}
const CATALOG: LlmProviderCatalogEntry[] = [
  { ...BASE, type: 'acct', label: 'Account co', iconUrl: '/a.svg', cloud: true },
  {
    ...BASE,
    type: 'mac',
    label: 'Mac co',
    iconUrl: '/m.svg',
    cloud: false,
    providerWidgets: [{ id: 'ai/apple-node', placement: 'connection' }],
  },
  {
    ...BASE,
    type: 'odd',
    label: 'Odd co',
    iconUrl: '/o.svg',
    cloud: false,
    providerWidgets: [{ id: 'ai/not-built', placement: 'connection' }],
  },
]
/** The Advanced section every HTTP provider carries: header names with a secret value each. */
const HEADERS: LlmProviderCatalogEntry['advancedSchema'] = {
  sections: [
    {
      id: 'headers',
      title: 'Extra headers',
      fields: [
        {
          type: 'editable-array',
          key: 'extraHeaders',
          label: 'Extra request headers',
          itemIdKey: 'name',
          rowTitleTemplate: '{name}',
          itemFields: [
            { type: 'text', key: 'name', label: 'Header' },
            { type: 'password', key: 'value', label: 'Value' },
          ],
        },
      ],
    },
  ],
}
CATALOG.push({
  ...BASE,
  type: 'hdr',
  label: 'Header co',
  iconUrl: '/h.svg',
  cloud: true,
  advancedSchema: HEADERS,
})
const KEPT = { $secret: null, v: 1, set: true }
const STORED: LlmProvider = {
  id: 'prov-1',
  addonId: 'ai',
  providerType: 'acct',
  name: 'Work',
  providerConfig: { apiKey: '__redacted__' },
  hasKey: true,
}

const { AiProviderDialog } = await import('../AiProviderDialog')

function renderDialog(provider: LlmProvider | null): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <AiProviderDialog catalog={CATALOG} provider={provider} onClose={vi.fn()} />
    </QueryClientProvider>,
  )
}

function keyInput(): HTMLInputElement {
  return screen.getByLabelText(/API key/) as HTMLInputElement
}

describe('AiProviderDialog', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows a stored key as an empty field, never as the redaction marker', () => {
    renderDialog(STORED)
    expect(keyInput().value).toBe('')
    expect(screen.getByText(/Leave the key empty to keep it/)).toBeTruthy()
  })

  it('sends no apiKey when the key was left empty (the stored one is kept)', async () => {
    renderDialog(STORED)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
    const sent = mockSave.mock.calls[0]?.[0] as {
      providerConfig: Record<string, unknown>
      id: string
    }
    expect(sent.id).toBe('prov-1')
    expect('apiKey' in sent.providerConfig).toBe(false)
  })

  it('sends no apiKey when a typed key was cleared again', async () => {
    renderDialog(STORED)
    fireEvent.change(keyInput(), { target: { value: 'sk-x' } })
    fireEvent.change(keyInput(), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
    const sent = mockSave.mock.calls[0]?.[0] as { providerConfig: Record<string, unknown> }
    expect('apiKey' in sent.providerConfig).toBe(false)
  })

  it('sends the key the operator typed', async () => {
    renderDialog(STORED)
    fireEvent.change(keyInput(), { target: { value: 'sk-new' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
    expect(mockSave.mock.calls[0]?.[0]).toMatchObject({ providerConfig: { apiKey: 'sk-new' } })
  })

  it('writes the Mac a provider widget picks into the saved connection', async () => {
    renderDialog({
      ...STORED,
      id: 'prov-2',
      providerType: 'mac',
      providerConfig: {},
      hasKey: false,
    })
    fireEvent.click(screen.getByTestId('stub-apple'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
    expect(mockSave.mock.calls[0]?.[0]).toMatchObject({ providerConfig: { nodeId: 'mac-1' } })
  })

  it('says so when the provider needs a widget this build does not have', () => {
    renderDialog({
      ...STORED,
      id: 'prov-3',
      providerType: 'odd',
      providerConfig: {},
      hasKey: false,
    })
    expect(screen.getByText(/does not have \(ai\/not-built\)/)).toBeTruthy()
  })

  describe('extra header values (planning#1530)', () => {
    const WITH_HEADERS: LlmProvider = {
      ...STORED,
      id: 'prov-4',
      providerType: 'hdr',
      providerConfig: {
        extraHeaders: [
          { name: 'X-One', value: '__redacted__' },
          { name: 'X-Two', value: '__redacted__' },
        ],
      },
    }
    const valueInputs = (): HTMLInputElement[] =>
      screen.getAllByLabelText<HTMLInputElement>('Value')
    const savedHeaders = async (): Promise<unknown> => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
      const config: unknown = mockSave.mock.calls[0]?.[0]?.['providerConfig']
      return typeof config === 'object' && config !== null && 'extraHeaders' in config
        ? config.extraHeaders
        : undefined
    }
    beforeEach(() => {
      renderDialog(WITH_HEADERS)
      fireEvent.click(screen.getByText('Advanced'))
    })

    it('shows the names and that a value is set, never the redaction marker', () => {
      expect(screen.getByText('X-One')).toBeTruthy()
      expect(valueInputs().map((i) => [i.type, i.value, i.placeholder])).toEqual([
        ['password', '', '••••••••'],
        ['password', '', '••••••••'],
      ])
    })

    it('an untouched value is sent as "keep"', async () => {
      expect(await savedHeaders()).toEqual([
        { name: 'X-One', value: KEPT },
        { name: 'X-Two', value: KEPT },
      ])
    })

    it('a typed value replaces only its own header', async () => {
      const second = valueInputs()[1]
      if (second === undefined) throw new Error('no second header')
      fireEvent.change(second, { target: { value: 'typed-value' } })
      expect(await savedHeaders()).toEqual([
        { name: 'X-One', value: KEPT },
        { name: 'X-Two', value: 'typed-value' },
      ])
    })

    it('a removed header leaves the list, and what was typed in it does not move to the next one', async () => {
      const first = valueInputs()[0]
      const remove = screen.getAllByRole('button', { name: /Remove/ })[0]
      if (first === undefined || remove === undefined) throw new Error('no first header')
      fireEvent.change(first, { target: { value: 'typed-value' } })
      fireEvent.click(remove)
      expect(valueInputs().map((i) => i.value)).toEqual([''])
      expect(await savedHeaders()).toEqual([{ name: 'X-Two', value: KEPT }])
    })
  })
})
