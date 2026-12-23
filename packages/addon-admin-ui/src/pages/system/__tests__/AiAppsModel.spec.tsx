/**
 * AI -> Profiles -> Defaults: the model people's apps are served with (`ai-assist` policy).
 *
 * Pinned here: "None" is a stored choice and is written as `null`; a save sends the WHOLE policy
 * with the limits exactly as they were read; the online switch exists only for a profile the hub
 * called online, and a new profile never inherits the permission; a read that failed or has not
 * answered never draws the picker (so it can never look like "None") and never saves.
 */
import type {
  AiAssistPolicy,
  AiAssistPolicyView,
  AiAssistVerdict,
  LlmProvider,
} from '@dominevo/types'
import { selectOption, selectOptionValues, waitForSelectRows } from '@dominevo/ui-library/testing'
import type { LinkableInstance } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Presence = 'pending' | 'present' | 'absent' | 'unknown'

/** Limits no default equals: a save that rebuilt them from defaults would not send these. */
const READ_LIMITS = {
  runsPerMinute: 11,
  concurrentPerPerson: 2,
  dailyTokensPerPerson: 77_000,
  maxInputChars: 5100,
  maxOutputChars: 3300,
  maxBatch: 13,
} as const

const LOCAL: AiAssistVerdict = { reach: 'hub-local', servedToPeople: true, blockedBy: null }
const CLOUD_BLOCKED: AiAssistVerdict = {
  reach: 'hub-cloud',
  servedToPeople: false,
  blockedBy: 'cloud-not-allowed',
}
const CLOUD_SERVED: AiAssistVerdict = { reach: 'hub-cloud', servedToPeople: true, blockedBy: null }
const NO_PROFILE: AiAssistVerdict = { reach: null, servedToPeople: false, blockedBy: 'no-profile' }

function view(
  profileId: string | null,
  verdict: AiAssistVerdict,
  allowCloud = false,
): AiAssistPolicyView {
  return { policy: { ...READ_LIMITS, profileId, allowCloud }, verdict }
}

let mockPresence: Presence = 'present'
let mockLlmPresence: Presence = 'present'
let mockProfiles: LinkableInstance[] = []
const mockGetPolicy = vi.fn(
  (): Promise<AiAssistPolicyView> => Promise.resolve(view(null, NO_PROFILE)),
)
const mockSetPolicy = vi.fn((_p: AiAssistPolicy): Promise<void> => Promise.resolve())
const mockSetDefault = vi.fn((): Promise<void> => Promise.resolve())
const mockListProviders = vi.fn((): Promise<readonly LlmProvider[]> => Promise.resolve([]))

interface ErrorBoxProps {
  readonly message: ReactNode
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : key),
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
          getDefaults: { query: vi.fn(() => Promise.resolve([])) },
          setDefault: { mutate: mockSetDefault },
          listProviders: { query: mockListProviders },
        },
        aiAssist: {
          getPolicy: { query: mockGetPolicy },
          setPolicy: { mutate: mockSetPolicy },
        },
      },
    }),
    ErrorBox: ({ message }: ErrorBoxProps) => <div role="alert">{message}</div>,
    useCapabilityPresence: (name: string) =>
      name === 'ai-assist' ? mockPresence : mockLlmPresence,
    useInstancesOfCap: () => ({ data: mockProfiles, isLoading: false, isError: false }),
  }
})

const { AiDefaultsCard } = await import('../AiDefaultsCard')
const { nextAppsPolicy } = await import('../ai-apps-model.helpers')

function profile(id: string, name: string, enabled = true): LinkableInstance {
  return {
    id,
    name,
    kind: 'llm-profile',
    recordKind: 'llm-profile',
    addonId: 'ai',
    state: 'ok',
    stateLabel: null,
    usable: true,
    enabled,
    formValues: { model: `${id}-model`, supportsVision: false },
  } satisfies LinkableInstance
}

interface RenderedCard {
  readonly client: QueryClient
  /** Draws the card again, as a parent would after the profile list changed. */
  readonly redraw: () => void
}

function renderCard(): RenderedCard {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // A new element each time: the same one would be skipped as unchanged.
  const tree = (): ReactNode => (
    <QueryClientProvider client={client}>
      <AiDefaultsCard />
    </QueryClientProvider>
  )
  const { rerender } = render(tree())
  return { client, redraw: () => rerender(tree()) }
}

function provider(baseUrl: string): LlmProvider {
  return {
    id: 'prov-1',
    addonId: 'ai',
    providerType: 'openai-compatible',
    name: 'Server',
    providerConfig: { baseUrl },
    hasKey: false,
  }
}

const TEXT_OFF =
  "Off: apps are not served. Turn it on and people's text leaves your home for an online service."
const TEXT_ON = "On: people's text leaves your home and goes to an online service."
const CONSENT_WITHDRAWN =
  'The permission for an online service no longer applies: Save withdraws it.'

/** Whether `later` comes after `earlier` in the document. */
function isBelow(earlier: Element, later: Element): boolean {
  return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

const PICKER = 'Model for apps'
const SWITCH = 'Allow an online service'

beforeEach(() => {
  vi.clearAllMocks()
  mockPresence = 'present'
  mockLlmPresence = 'present'
  mockProfiles = [profile('p-local', 'Local model'), profile('p-cloud', 'Cloud model')]
  mockGetPolicy.mockImplementation(() => Promise.resolve(view(null, NO_PROFILE)))
  mockSetPolicy.mockImplementation(() => Promise.resolve())
  mockListProviders.mockImplementation(() => Promise.resolve([]))
})

describe('Model for apps — what is shown', () => {
  it('says apps are not served when the stored choice is None, with no online switch', async () => {
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    expect(picker).toHaveValue('')
    expect(screen.getByText('Apps are not served by this hub.')).toBeTruthy()
    expect(screen.queryByRole('switch', { name: SWITCH })).toBeNull()
  })

  it('says the text stays on your machines for a local profile, with no online switch', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    renderCard()
    await waitFor(() => expect(screen.getByLabelText(PICKER)).toHaveValue('p-local'))
    expect(screen.getByText("People's text stays on your machines.")).toBeTruthy()
    expect(screen.queryByRole('switch', { name: SWITCH })).toBeNull()
  })

  it('shows the switch off and the reason in words for an online profile not yet allowed', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-cloud', CLOUD_BLOCKED)))
    renderCard()
    const toggle = await screen.findByRole('switch', { name: SWITCH })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    // Under the switch, and already saying what turning it on does.
    expect(isBelow(toggle, screen.getByText(TEXT_OFF))).toBe(true)
    expect(screen.queryByText(/cloud-not-allowed/)).toBeNull()
  })

  it('shows the switch on and where the text goes for an allowed online profile', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-cloud', CLOUD_SERVED, true)))
    renderCard()
    const toggle = await screen.findByRole('switch', { name: SWITCH })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(isBelow(toggle, screen.getByText(TEXT_ON))).toBe(true)
  })

  it('says a switched-off profile serves nobody', async () => {
    mockProfiles = [profile('p-local', 'Local model', false)]
    mockGetPolicy.mockImplementation(() =>
      Promise.resolve(
        view('p-local', {
          reach: 'hub-local',
          servedToPeople: false,
          blockedBy: 'profile-disabled',
        }),
      ),
    )
    renderCard()
    expect(
      await screen.findByText('This profile is switched off: apps are not served until it is on.'),
    ).toBeTruthy()
  })

  it('keeps a stored profile that no longer exists selected and says so', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-gone', NO_PROFILE)))
    renderCard()
    await waitFor(() => expect(screen.getByLabelText(PICKER)).toHaveValue('p-gone'))
    expect(selectOptionValues(screen.getByLabelText(PICKER))).toContain('p-gone')
    expect(screen.getByText('This profile no longer exists: apps are not served.')).toBeTruthy()
    expect(screen.queryByText('Apps are not served by this hub.')).toBeNull()
  })
})

describe('Model for apps — unanswered is not None', () => {
  it('draws no picker and no Save when the policy read failed', async () => {
    mockGetPolicy.mockImplementation(() => Promise.reject(new Error('store offline')))
    renderCard()
    expect(await screen.findByText(/could not read the model for apps/i)).toBeTruthy()
    expect(screen.queryByLabelText(PICKER)).toBeNull()
    expect(screen.queryByText('Apps are not served by this hub.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(mockSetPolicy).not.toHaveBeenCalled()
  })

  it('draws a placeholder, not the picker, while the policy read is in flight', async () => {
    mockGetPolicy.mockImplementation(() => new Promise<AiAssistPolicyView>(() => {}))
    renderCard()
    expect(await screen.findByTestId('ai-apps-model-pending')).toBeTruthy()
    expect(screen.queryByLabelText(PICKER)).toBeNull()
    expect(screen.queryByText('Apps are not served by this hub.')).toBeNull()
  })

  it('does not read the policy while the capability check is pending', async () => {
    mockPresence = 'pending'
    renderCard()
    expect(await screen.findByTestId('ai-apps-model-pending')).toBeTruthy()
    expect(mockGetPolicy).not.toHaveBeenCalled()
    expect(screen.queryByLabelText(PICKER)).toBeNull()
  })

  it('says the check failed, never "not served", when the capability check did not answer', async () => {
    mockPresence = 'unknown'
    renderCard()
    expect(await screen.findByText(/could not check whether this hub serves apps/i)).toBeTruthy()
    expect(mockGetPolicy).not.toHaveBeenCalled()
    expect(screen.queryByLabelText(PICKER)).toBeNull()
  })

  it('draws nothing for apps when the hub has no ai-assist capability', async () => {
    mockPresence = 'absent'
    renderCard()
    await screen.findByLabelText('Default text profile')
    expect(screen.queryByText(PICKER)).toBeNull()
    expect(mockGetPolicy).not.toHaveBeenCalled()
  })
})

describe('Model for apps — saving', () => {
  it('holds the pick until Save and writes the whole policy with the limits as read', async () => {
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'p-local'))
    selectOption(picker, 'p-local')
    expect(mockSetPolicy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenCalledWith({
        ...READ_LIMITS,
        profileId: 'p-local',
        allowCloud: false,
      }),
    )
    // Only the apps policy changed: the purpose defaults are not rewritten.
    expect(mockSetDefault).not.toHaveBeenCalled()
  })

  it('writes None as null, never the empty string', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitFor(() => expect(picker).toHaveValue('p-local'))
    selectOption(picker, '')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenCalledWith({
        ...READ_LIMITS,
        profileId: null,
        allowCloud: false,
      }),
    )
  })

  it('writes the online switch only on Save', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-cloud', CLOUD_BLOCKED)))
    renderCard()
    fireEvent.click(await screen.findByRole('switch', { name: SWITCH }))
    expect(screen.getByRole('switch', { name: SWITCH })).toHaveAttribute('aria-checked', 'true')
    expect(mockSetPolicy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenCalledWith({
        ...READ_LIMITS,
        profileId: 'p-cloud',
        allowCloud: true,
      }),
    )
  })

  it('hides the switch for a profile not saved yet and never carries the permission to it', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-cloud', CLOUD_SERVED, true)))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitFor(() => expect(picker).toHaveValue('p-cloud'))
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'p-local'))
    selectOption(picker, 'p-local')
    expect(screen.queryByRole('switch', { name: SWITCH })).toBeNull()
    expect(screen.getByText('Save to see where the text goes with this profile.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenCalledWith({
        ...READ_LIMITS,
        profileId: 'p-local',
        allowCloud: false,
      }),
    )
  })

  it('discards the pick back to the stored choice without writing', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitFor(() => expect(picker).toHaveValue('p-local'))
    selectOption(picker, '')
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.getByLabelText(PICKER)).toHaveValue('p-local'))
    expect(mockSetPolicy).not.toHaveBeenCalled()
  })

  it('shows a refused save and keeps the pick', async () => {
    mockSetPolicy.mockImplementation(() => Promise.reject(new Error('policy store refused')))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'p-local'))
    selectOption(picker, 'p-local')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/policy store refused/)).toBeTruthy()
    expect(screen.getByLabelText(PICKER)).toHaveValue('p-local')
  })
})

describe('Model for apps — a read that fails later', () => {
  /** The older answer is still in the query cache: it must not be drawn, nor saved over. */
  it('withdraws the picker when the read after a save fails', async () => {
    mockGetPolicy
      .mockImplementationOnce(() => Promise.resolve(view(null, NO_PROFILE)))
      .mockImplementation(() => Promise.reject(new Error('store offline')))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'p-local'))
    selectOption(picker, 'p-local')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/could not read the model for apps/i)).toBeTruthy()
    expect(screen.queryByLabelText(PICKER)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(mockSetPolicy).toHaveBeenCalledTimes(1)
  })
})

describe('nextAppsPolicy', () => {
  it('is null when nothing differs from what was read', () => {
    expect(nextAppsPolicy(view('p-cloud', CLOUD_SERVED, true), {})).toBeNull()
    expect(nextAppsPolicy(view('p-cloud', CLOUD_SERVED, true), { allowCloud: true })).toBeNull()
  })

  it('withdraws a stored permission whenever the saved profile is not an online service', () => {
    // A permission left behind would serve the profile the day its address is pointed online.
    const withdrawn = { ...READ_LIMITS, allowCloud: false }
    expect(nextAppsPolicy(view('p-local', LOCAL, true), {})).toEqual({
      ...withdrawn,
      profileId: 'p-local',
    })
    expect(nextAppsPolicy(view('p-gone', NO_PROFILE, true), {})).toEqual({
      ...withdrawn,
      profileId: 'p-gone',
    })
    expect(nextAppsPolicy(view(null, NO_PROFILE, true), {})).toEqual({
      ...withdrawn,
      profileId: null,
    })
    expect(nextAppsPolicy(view('p-local', LOCAL, false), {})).toBeNull()
  })

  it('ignores a switch draft once the profile changed', () => {
    const next = nextAppsPolicy(view('p-cloud', CLOUD_BLOCKED), {
      profileId: 'p-other',
      allowCloud: true,
    })
    expect(next).toEqual({ ...READ_LIMITS, profileId: 'p-other', allowCloud: false })
  })
})

describe('Model for apps — a permission never outlives the online profile it was given to', () => {
  it('offers a Save that withdraws the permission of a profile that is no longer online', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL, true)))
    renderCard()
    expect(await screen.findByText(CONSENT_WITHDRAWN)).toBeTruthy()
    expect(mockSetPolicy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenCalledWith({
        ...READ_LIMITS,
        profileId: 'p-local',
        allowCloud: false,
      }),
    )
  })

  it('says nothing about a permission when none is stored', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    renderCard()
    await screen.findByText("People's text stays on your machines.")
    expect(screen.queryByText(CONSENT_WITHDRAWN)).toBeNull()
  })
})

describe('Model for apps — the verdict follows what it was computed from', () => {
  it('reads the policy again when a profile is switched off elsewhere on the page', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    const card = renderCard()
    await screen.findByText("People's text stays on your machines.")
    expect(mockGetPolicy).toHaveBeenCalledTimes(1)

    mockProfiles = [profile('p-local', 'Local model', false), profile('p-cloud', 'Cloud model')]
    mockGetPolicy.mockImplementation(() =>
      Promise.resolve(
        view('p-local', {
          reach: 'hub-local',
          servedToPeople: false,
          blockedBy: 'profile-disabled',
        }),
      ),
    )
    card.redraw()
    expect(
      await screen.findByText('This profile is switched off: apps are not served until it is on.'),
    ).toBeTruthy()
    expect(mockGetPolicy).toHaveBeenCalledTimes(2)
  })

  it('reads the policy again when a profile is edited or deleted', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    const card = renderCard()
    await screen.findByText("People's text stays on your machines.")

    mockProfiles = [
      { ...profile('p-local', 'Local model'), formValues: { model: 'another-model' } },
      profile('p-cloud', 'Cloud model'),
    ]
    card.redraw()
    await waitFor(() => expect(mockGetPolicy).toHaveBeenCalledTimes(2))

    mockProfiles = [profile('p-cloud', 'Cloud model')]
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', NO_PROFILE)))
    card.redraw()
    expect(
      await screen.findByText('This profile no longer exists: apps are not served.'),
    ).toBeTruthy()
    expect(mockGetPolicy).toHaveBeenCalledTimes(3)
  })

  it('reads the policy again when the address of a provider changes', async () => {
    mockListProviders.mockImplementation(() => Promise.resolve([provider('http://10.0.0.5:11434')]))
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    const card = renderCard()
    await screen.findByText("People's text stays on your machines.")
    await waitFor(() => expect(mockListProviders).toHaveBeenCalledTimes(1))
    expect(mockGetPolicy).toHaveBeenCalledTimes(1)

    // The provider dialog saved an online address and invalidated the provider list.
    mockListProviders.mockImplementation(() =>
      Promise.resolve([provider('https://example.com/v1')]),
    )
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', CLOUD_BLOCKED)))
    await card.client.invalidateQueries({ queryKey: ['llm', 'listProviders'] })
    expect(await screen.findByRole('switch', { name: SWITCH })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(mockGetPolicy).toHaveBeenCalledTimes(2)
  })

  it('does not read the policy again when a redraw brings the same profiles', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    const card = renderCard()
    await screen.findByText("People's text stays on your machines.")
    mockProfiles = [profile('p-local', 'Local model'), profile('p-cloud', 'Cloud model')]
    card.redraw()
    await screen.findByText("People's text stays on your machines.")
    expect(mockGetPolicy).toHaveBeenCalledTimes(1)
  })
})
