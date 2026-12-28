/**
 * The Providers section: accounts and local machines as one table, the confirmed delete whose
 * refusal (a provider that profiles use) reaches the operator, and "Test connection" as a result
 * rather than a throw. The table itself is its own spec; here a stand-in runs each column and the
 * destructive spec the way the real table does (run, report a failure to `onRowActionError`).
 */
import type { LlmProvider, LlmProviderCatalogEntry } from '@dominevo/types'
import type { DataTableProps, DataTableRowApi } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toasts: { title: string; message: string; severity: string }[] = []
const mockDelete = vi.fn((_i: { addonId: string; id: string }): Promise<void> => Promise.resolve())
const mockTest = vi.fn((_i: { addonId: string; providerId: string }) =>
  Promise.resolve<unknown>({
    ok: true,
    models: [{ id: 'm1' }, { id: 'm2' }],
    source: 'live',
  }),
)
const mockSave = vi.fn((_i: Record<string, unknown>) => Promise.resolve({}))

let PROVIDERS: readonly LlmProvider[] = []
const BOTH: readonly LlmProvider[] = [
  {
    id: 'prov-a',
    addonId: 'ai',
    providerType: 'anthropic',
    name: 'Claude (work)',
    providerConfig: {},
    hasKey: true,
    online: true,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
  {
    id: 'prov-l',
    addonId: 'ai',
    providerType: 'lmstudio',
    name: 'LM Studio NAS',
    providerConfig: { baseUrl: 'http://192.0.2.40:1234/v1' },
    hasKey: false,
    online: false,
    usesYourData: false,
    quota: null,
    quotaState: null,
  },
]

const ENTRY: Omit<LlmProviderCatalogEntry, 'type' | 'label' | 'iconUrl' | 'cloud'> = {
  wire: 'openai',
  kind: 'openai',
  baseUrlEditable: true,
  keyRequired: false,
  nodeHosted: false,
  connectionSchema: { sections: [] },
  features: { vision: false, tools: false, streaming: true },
  visionEditable: true,
  modelCatalog: 'fetch',
  profileFields: [],
  fallbackModels: [],
}

const CATALOG: LlmProviderCatalogEntry[] = [
  {
    ...ENTRY,
    type: 'anthropic',
    label: 'Anthropic',
    iconUrl: '/a.svg',
    cloud: true,
  },
  {
    ...ENTRY,
    type: 'lmstudio',
    label: 'LM Studio',
    iconUrl: '/l.svg',
    cloud: false,
  },
]

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown, vars?: Record<string, unknown>) => {
      const template = typeof fallback === 'string' ? fallback : key
      return vars === undefined
        ? template
        : template.replace(/\{\{(\w+)\}\}/g, (whole, n: string) =>
            n in vars ? String(vars[n]) : whole,
          )
    },
  }),
}))

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...real,
    pushToast: (t: { title: string; message: string; severity: string }) => toasts.push(t),
    useSystem: () => ({
      trpcClient: {
        llm: {
          listProviderCatalog: { query: () => Promise.resolve(CATALOG) },
          listProviders: { query: () => Promise.resolve(PROVIDERS) },
          deleteProvider: { mutate: mockDelete },
          testProvider: { mutate: mockTest },
          saveProvider: { mutate: mockSave },
        },
      },
    }),
    DataTable: (props: DataTableProps<LlmProvider>) => {
      const api = (row: LlmProvider): DataTableRowApi<LlmProvider> => ({
        destructive: async (_row, spec) => {
          try {
            await spec.run()
            return true
          } catch (err: unknown) {
            props.onRowActionError?.(err instanceof Error ? err.message : String(err), row)
            return false
          }
        },
      })
      return (
        <div>
          {props.rows.map((row) => (
            <div key={props.rowKey?.(row, 0)} data-testid={`row-${row.id}`}>
              {props.columns.map((c) => (
                <span key={c.key} data-testid={`${row.id}-${c.key}`}>
                  {c.render(row, 0, api(row))}
                </span>
              ))}
            </div>
          ))}
        </div>
      )
    },
  }
})

const { AiProvidersSection } = await import('../AiProviders')

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <AiProvidersSection />
    </QueryClientProvider>,
  )
}

describe('AiProvidersSection', () => {
  beforeEach(() => {
    toasts.length = 0
    PROVIDERS = BOTH
    vi.clearAllMocks()
  })

  it('lists an account and a local machine with their type, endpoint and key state', async () => {
    renderSection()
    expect(await screen.findByTestId('prov-a-name')).toHaveTextContent('Claude (work)')
    expect(screen.getByTestId('prov-a-type')).toHaveTextContent('Account')
    expect(screen.getByTestId('prov-a-key')).toHaveTextContent('set')
    expect(screen.getByTestId('prov-l-type')).toHaveTextContent('Local machine')
    expect(screen.getByTestId('prov-l-where')).toHaveTextContent('http://192.0.2.40:1234/v1')
    expect(screen.getByTestId('prov-l-key').textContent).toBe('')
  })

  describe('the state of an account', () => {
    const NOW_USED = { windows: [], observed: [], resting: false, restingUntil: null }
    const state = async (over: Partial<LlmProvider>): Promise<HTMLElement> => {
      PROVIDERS = BOTH.map((one) => (one.id === 'prov-a' ? { ...one, ...over } : one))
      renderSection()
      return screen.findByTestId('prov-a-account')
    }

    it('says until when an account rests, and what it allows', async () => {
      const cell = await state({
        usesYourData: true,
        quota: { freeOnly: true, windows: [] },
        quotaState: { ...NOW_USED, resting: true, restingUntil: Date.UTC(2030, 0, 2, 12) },
      })
      expect(cell).toHaveTextContent(/Resting until .*30/)
      expect(cell).toHaveTextContent('Free quota only')
      expect(cell).toHaveTextContent('It uses what it is sent')
    })

    it('does not draw a use that was not read as no use', async () => {
      expect(await state({ quotaState: null })).toHaveTextContent('Use cannot be read')
    })

    it('says that a key cannot be read', async () => {
      expect(await state({ keyLocked: 'locked' })).toHaveTextContent('Key cannot be read')
    })

    it('says nothing of an account in order, nor of a machine at home', async () => {
      expect((await state({ quotaState: NOW_USED })).textContent).toBe('')
      expect(screen.getByTestId('prov-l-account').textContent).toBe('')
    })
  })

  it('shows the refusal when a provider that profiles use is deleted', async () => {
    mockDelete.mockRejectedValueOnce(new Error('used by 1 profile'))
    renderSection()
    const row = await screen.findByTestId('prov-a-actions')
    fireEvent.click(row.querySelectorAll('button')[2] as HTMLElement)
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith({ addonId: 'ai', id: 'prov-a' }))
    await waitFor(() => expect(toasts).toHaveLength(1))
    expect(toasts[0]).toMatchObject({
      title: 'Claude (work)',
      severity: 'critical',
      message: 'used by 1 profile',
    })
  })

  it('reports a test as a result: models counted, not a thrown error', async () => {
    renderSection()
    const row = await screen.findByTestId('prov-a-actions')
    fireEvent.click(row.querySelectorAll('button')[0] as HTMLElement)
    await waitFor(() => expect(toasts).toHaveLength(1))
    expect(toasts[0]).toMatchObject({
      title: 'Claude (work)',
      severity: 'info',
    })
    expect(toasts[0]?.message).toContain('2 models')
  })

  it("reports a refused test with the endpoint's message", async () => {
    mockTest.mockResolvedValueOnce({
      ok: false,
      code: 'auth',
      message: 'Invalid key',
    })
    renderSection()
    const row = await screen.findByTestId('prov-a-actions')
    fireEvent.click(row.querySelectorAll('button')[0] as HTMLElement)
    await waitFor(() => expect(toasts).toHaveLength(1))
    expect(toasts[0]).toMatchObject({
      severity: 'critical',
      message: 'Invalid key',
    })
  })
})
