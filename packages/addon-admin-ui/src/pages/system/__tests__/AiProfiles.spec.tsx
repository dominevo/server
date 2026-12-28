/**
 * Component tests for the AI page.
 *
 * Pinned here: the DEFAULT-PROFILE surface (`llm.getDefaults` / `llm.setDefault`, the chain every
 * consumer falls back to), the page structure (tabs are URL state, presence is answered before
 * anything renders), and the Profiles section being the shared instances table over the `llm`
 * function cap with the model / vision / node columns read from each record's form values.
 */

import { selectOption, selectOptionValues, waitForSelectRows } from '@dominevo/ui-library/testing'
import type { LlmDefaultStatus } from '@dominevo/types'
import { DETACHED_ROW_API, type LinkableInstance } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstancesTableProps } from '../../../components/instances/InstancesTable'
import type { PanelRow } from '../../../components/instances/instances-model'

let mockProfiles: LinkableInstance[] = []
let mockDefaults: LlmDefaultStatus[] = []
let mockPresence: 'pending' | 'present' | 'absent' | 'unknown' = 'present'
const mockGetDefaults = vi.fn(
  (): Promise<readonly LlmDefaultStatus[]> => Promise.resolve(mockDefaults),
)
const mockSetDefault = vi.fn(
  (_i: { selector: unknown; profileId: string | null }): Promise<void> => Promise.resolve(),
)
const mockTableProps = vi.fn((_p: Pick<InstancesTableProps, 'functionCap' | 'addLabel'>) => {})

interface ErrorBoxProps {
  readonly title?: string
  readonly message: ReactNode
  readonly onRetry?: () => void
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown, vars?: Record<string, unknown>) => {
      const template = typeof fallback === 'string' ? fallback : key
      if (vars === undefined) return template
      return template.replace(/\{\{(\w+)\}\}/g, (whole, name: string) =>
        name in vars ? String(vars[name]) : whole,
      )
    },
    i18n: { language: 'en' },
  }),
}))

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...real,
    useSystem: () => ({
      trpcClient: {
        llm: {
          getDefaults: { query: mockGetDefaults },
          setDefault: { mutate: mockSetDefault },
          getUsage: { query: vi.fn(() => Promise.resolve([])) },
          listRuntimeNodes: { query: vi.fn(() => Promise.resolve([])) },
          listModelCatalog: { query: vi.fn(() => Promise.resolve([])) },
        },
        // The Defaults card also reads the model for apps; its own spec is AiAppsModel.spec.tsx.
        aiAssist: {
          getPolicy: { query: vi.fn(() => new Promise<never>(() => {})) },
          setPolicy: { mutate: vi.fn() },
        },
        deviceManager: { listAll: { query: vi.fn(() => Promise.resolve([])) } },
        pipelineAnalytics: {
          listRecentTracks: {
            query: vi.fn(() => Promise.resolve({ tracks: [], nextCursor: null })),
          },
        },
        addons: { custom: { mutate: vi.fn() } },
      },
    }),
    ErrorBox: ({ message, onRetry }: ErrorBoxProps) => (
      <div>
        {message}
        {onRetry !== undefined && (
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        )}
      </div>
    ),
    useCapabilityPresence: () => mockPresence,
    useInstancesOfCap: () => ({
      data: mockProfiles,
      isLoading: false,
      isError: false,
      isSuccess: true,
      error: null,
    }),
  }
})

/** The table is its own spec; here it shows what the page hands it: the cap, the add label and the columns. */
vi.mock('../../../components/instances/InstancesTable', () => ({
  InstancesTable: (props: InstancesTableProps) => {
    mockTableProps(props)
    return (
      <div data-testid="instances-table">
        <button type="button">{props.addLabel}</button>
        {mockProfiles.map((p) => {
          const row: PanelRow = {
            kind: 'instance',
            key: p.id,
            addonId: 'ai',
            providerName: 'AI',
            id: p.id,
            name: p.name,
            configured: true,
            enabled: p.enabled,
            status: undefined,
            canTest: true,
          }
          return (
            <div key={p.id} data-testid={`row-${p.id}`}>
              <span>{p.name}</span>
              <span data-testid={`delete-note-${p.id}`}>{props.deleteNote?.(row) ?? ''}</span>
              {(props.extraColumns ?? []).map((c) => (
                <span key={c.key} data-testid={`${p.id}-${c.key}`}>
                  {c.render(row, 0, DETACHED_ROW_API)}
                </span>
              ))}
            </div>
          )
        })}
      </div>
    )
  },
}))

const { AiProfilesPage } = await import('../AiProfiles')

function profile(
  over: Partial<LinkableInstance> & {
    formValues?: Record<string, unknown>
  } = {},
) {
  const { formValues, ...rest } = over
  return {
    id: 'p-vision',
    name: 'Mac LM-Studio Qwen3-VL 8B',
    kind: 'openai-compatible',
    addonId: 'ai',
    state: 'ok',
    stateLabel: null,
    usable: true,
    enabled: true,
    formValues: {
      providerId: 'prov-1',
      model: 'qwen/qwen3-vl-8b',
      abilities: [{ ability: 'pictures', origin: 'table', on: true, test: null }],
      ...formValues,
    },
    ...rest,
    recordKind: rest.recordKind ?? 'openai-compatible',
  } satisfies LinkableInstance
}

/** Answers what draws the page again, for a spec that changed what the hub serves. */
function renderPage(initialUrl = '/system/ai?tab=profiles'): () => void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const page = (): ReactElement => (
    <MemoryRouter initialEntries={[initialUrl]}>
      <QueryClientProvider client={client}>
        <AiProfilesPage />
      </QueryClientProvider>
    </MemoryRouter>
  )
  const { rerender } = render(page())
  return () => rerender(page())
}

describe('AiProfilesPage — default profiles', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPresence = 'present'
    mockProfiles = [
      profile(),
      profile({
        id: 'p-text',
        name: 'Local Qwen 1.5B',
        formValues: { model: 'qwen-1.5b', abilities: [] },
      }),
    ]
    mockDefaults = []
  })

  it('opens on the Providers tab when the URL names none', async () => {
    renderPage('/system/ai')
    expect(await screen.findByRole('tab', { name: 'Providers', selected: true })).toBeTruthy()
  })

  it('offers a vision default picker listing only vision-capable profiles', async () => {
    renderPage()
    const picker = await screen.findByLabelText('Default vision profile')
    await waitForSelectRows(picker, (rows) => rows.length === 2)
    const options = selectOptionValues(picker)
    expect(options).toContain('p-vision')
    expect(options).not.toContain('p-text')
  })

  it('sets the vision default through llm.setDefault', async () => {
    renderPage()
    const picker = await screen.findByLabelText('Default vision profile')
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'p-vision'))
    selectOption(picker, 'p-vision')
    // A draft until Save (planning#675).
    expect(mockSetDefault).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetDefault).toHaveBeenCalledWith({
        selector: { purpose: 'vision' },
        profileId: 'p-vision',
      }),
    )
  })

  it('clears a default by choosing none (profileId null, never the empty string)', async () => {
    mockDefaults = [{ selector: { purpose: 'text' }, profileId: 'p-text' }]
    renderPage()
    const picker = await screen.findByLabelText('Default text profile')
    await waitFor(() => expect(picker).toHaveValue('p-text'))
    selectOption(picker, '')
    expect(mockSetDefault).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetDefault).toHaveBeenCalledWith({
        selector: { purpose: 'text' },
        profileId: null,
      }),
    )
  })

  /** A default nobody can use answers nobody: the reason and what stops are said where it is set. */
  it.each([
    ['missing', 'ai.problemMissing'],
    ['disabled', 'ai.problemDisabled'],
    ['not-served', 'ai.problemNotServed'],
    ['no-model', 'ai.problemNoModel'],
    ['no-vision', 'ai.problemNoVision'],
  ] as const)('draws a %s default as broken, with what stops working', async (problem, reason) => {
    mockDefaults = [{ selector: { purpose: 'vision' }, profileId: 'p-vision', problem }]
    renderPage()
    const line = await screen.findByTestId('llm-default-problem-vision')
    expect(line).toHaveTextContent(reason)
    expect(line).toHaveTextContent('ai.stopsVision')
    expect(screen.queryByTestId('llm-default-problem-text')).toBeNull()
  })

  it('draws no problem for a default that works', async () => {
    mockDefaults = [{ selector: { purpose: 'vision' }, profileId: 'p-vision' }]
    renderPage()
    await waitFor(async () =>
      expect(await screen.findByLabelText('Default vision profile')).toHaveValue('p-vision'),
    )
    expect(screen.queryByTestId('llm-default-problem-vision')).toBeNull()
  })

  it('judges a pick before it is saved', async () => {
    mockProfiles = [profile({ enabled: false })]
    renderPage()
    const picker = await screen.findByLabelText('Default vision profile')
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'p-vision'))
    selectOption(picker, 'p-vision')
    expect(await screen.findByTestId('llm-default-problem-vision')).toHaveTextContent(
      'ai.problemDisabled',
    )
  })

  it('shows the default of one feature, and clears it with Save', async () => {
    mockDefaults = [
      { selector: { consumer: 'package-confirm' }, profileId: 'gone', problem: 'missing' },
    ]
    renderPage()
    const picker = await screen.findByLabelText('Default for package-confirm')
    expect(screen.getByTestId('llm-default-problem-consumer:package-confirm')).toHaveTextContent(
      'ai.stopsConsumer',
    )
    selectOption(picker, '')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetDefault).toHaveBeenCalledWith({
        selector: { consumer: 'package-confirm' },
        profileId: null,
      }),
    )
  })

  it('says why the hub refused a save, and keeps the pick', async () => {
    mockSetDefault.mockRejectedValueOnce(new Error('profile "x" cannot be a default'))
    renderPage()
    const picker = await screen.findByLabelText('Default vision profile')
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'p-vision'))
    selectOption(picker, 'p-vision')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot be a default')
    expect(picker).toHaveValue('p-vision')
  })

  /** An answer that has not come is not "None" (D315). */
  it('defaults that are still being read are drawn as loading, never as None', async () => {
    mockGetDefaults.mockImplementationOnce(() => new Promise<never>(() => {}))
    renderPage()
    expect(await screen.findAllByTestId('llm-default-pending')).toHaveLength(2)
    expect(screen.queryByLabelText('Default text profile')).toBeNull()
    expect(screen.getByTestId('p-vision-default-pending')).toBeInTheDocument()
    expect(screen.getByTestId('delete-note-p-vision')).toHaveTextContent(/not known/)
  })

  it('defaults that could not be read are an error with a way to ask again', async () => {
    mockGetDefaults.mockRejectedValueOnce(new Error('no answer'))
    mockDefaults = [{ selector: { purpose: 'vision' }, profileId: 'p-vision' }]
    renderPage()
    expect(await screen.findByText(/Could not read the defaults/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Default text profile')).toBeNull()
    expect(screen.getByTestId('p-vision-model')).toHaveTextContent('Default for: not known')
    expect(screen.getByTestId('delete-note-p-vision')).toHaveTextContent(/not known/)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByLabelText('Default vision profile')).toHaveValue('p-vision')
    expect(screen.queryByText(/Could not read the defaults/)).toBeNull()
  })

  /** The hub judges a default when it is read; the last profile going is a change like any other. */
  it('asks the hub again when the last profile goes', async () => {
    mockProfiles = [profile()]
    mockDefaults = [{ selector: { purpose: 'vision' }, profileId: 'p-vision' }]
    const rerender = renderPage()
    await screen.findByLabelText('Default vision profile')
    expect(mockGetDefaults).toHaveBeenCalledTimes(1)
    mockProfiles = []
    mockDefaults = [{ selector: { purpose: 'vision' }, profileId: 'p-vision', problem: 'missing' }]
    rerender()
    await waitFor(() => expect(mockGetDefaults).toHaveBeenCalledTimes(2))
  })

  it.each([
    ['gone', [], 'ai.problemMissing'],
    ['switched off', [profile({ enabled: false })], 'ai.problemDisabled'],
  ] as const)('a default whose profile is %s is broken also when an older addon says nothing', async (_how, left, reason) => {
    mockProfiles = [...left]
    mockDefaults = [{ selector: { purpose: 'vision' }, profileId: 'p-vision' }]
    renderPage()
    expect(await screen.findByTestId('llm-default-problem-vision')).toHaveTextContent(reason)
  })

  /** What a node reports about pictures reaches the hub, not this row. */
  it('leaves to the hub what the row cannot know', async () => {
    mockProfiles = [profile({ formValues: { abilities: [] } })]
    mockDefaults = [{ selector: { purpose: 'vision' }, profileId: 'p-vision' }]
    renderPage()
    await screen.findByLabelText('Default vision profile')
    expect(screen.queryByTestId('llm-default-problem-vision')).toBeNull()
  })

  it('names the defaults a profile is used by, in its row and before it is deleted', async () => {
    mockDefaults = [
      { selector: { purpose: 'vision' }, profileId: 'p-vision' },
      { selector: { consumer: 'package-confirm' }, profileId: 'p-vision' },
    ]
    renderPage()
    await waitFor(() =>
      expect(screen.getByTestId('p-vision-model')).toHaveTextContent('package-confirm'),
    )
    expect(screen.getByTestId('delete-note-p-vision')).toHaveTextContent('package-confirm')
    expect(screen.getByTestId('delete-note-p-text')).toHaveTextContent('')
  })
})

describe('AiProfilesPage — the profiles section', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPresence = 'present'
    mockProfiles = [profile()]
    mockDefaults = []
  })

  it('is the instances table over the llm function cap, with its own Add profile action', async () => {
    renderPage()
    expect(await screen.findByTestId('instances-table')).toBeTruthy()
    expect(mockTableProps).toHaveBeenCalledWith(
      expect.objectContaining({ functionCap: 'llm', addLabel: 'Add profile' }),
    )
  })

  it('draws model, vision and node from the record form values', async () => {
    mockProfiles = [
      profile({
        formValues: {
          providerId: 'prov-1',
          model: 'qwen/qwen3-vl-8b',
          abilities: [{ ability: 'pictures', origin: 'table', on: true, test: null }],
          nodeId: 'hub',
        },
      }),
    ]
    renderPage()
    expect(await screen.findByTestId('p-vision-model')).toHaveTextContent('qwen/qwen3-vl-8b')
    expect(screen.getByTestId('p-vision-vision')).toHaveTextContent('vision')
    expect(screen.getByTestId('p-vision-node')).toHaveTextContent('hub')
  })

  it('shows no vision badge for a text-only profile', async () => {
    mockProfiles = [profile({ formValues: { model: 'm', abilities: [] } })]
    renderPage()
    expect((await screen.findByTestId('p-vision-vision')).textContent).toBe('')
  })
})

describe('AiProfilesPage — the common admin page structure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPresence = 'present'
    mockProfiles = [profile()]
    mockDefaults = []
  })

  it('opens the tab named in the URL, not always the first one', async () => {
    renderPage('/system/ai?tab=usage')
    expect(await screen.findByText('No AI calls in this window.')).toBeTruthy()
    expect(screen.queryByLabelText('Default vision profile')).toBeNull()
  })

  /** D315: an unanswered registry read must never read as "not installed". */
  it('renders a placeholder, not an absence, while the llm capability check is pending', async () => {
    mockPresence = 'pending'
    renderPage()
    expect(await screen.findByTestId('ai-presence-pending')).toBeTruthy()
    expect(screen.queryByText('AI is not installed')).toBeNull()
    expect(mockTableProps).not.toHaveBeenCalled()
  })

  it('says AI is not installed only when the registry answered with no provider', async () => {
    mockPresence = 'absent'
    renderPage()
    expect(await screen.findByText('AI is not installed')).toBeTruthy()
    expect(screen.queryByText('Add profile')).toBeNull()
  })

  it('renders the usage window picker even when the window has no calls', async () => {
    renderPage('/system/ai?tab=usage')
    expect(await screen.findByText('No AI calls in this window.')).toBeTruthy()
    expect(screen.getByLabelText('Window')).toBeTruthy()
  })
})
