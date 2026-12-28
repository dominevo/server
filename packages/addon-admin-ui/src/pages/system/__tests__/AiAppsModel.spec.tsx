/**
 * AI -> Profiles -> Defaults: the model people's apps are served with (`ai-assist` policy).
 *
 * Pinned here: "None" is a stored choice and is written as an empty list; a save sends the WHOLE policy
 * with the limits exactly as they were read; the online switch exists only for a profile the hub
 * called online, and a new profile never inherits the permission; a read that failed or has not
 * answered never draws the picker (so it can never look like "None") and never saves.
 */
import type {
  AiAssistDestination,
  AiAssistProfileVerdict,
  AiAssistPolicyView,
  AiAssistPolicyWrite,
  AiAssistPolicyWriteResult,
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

const AT_HOME: AiAssistDestination = {
  providerType: 'ollama',
  address: 'http://ollama.lan:11434/v1',
  fingerprint: 'FINGERPRINT-HOME',
}
const ONLINE: AiAssistDestination = {
  providerType: 'openai-compatible',
  address: 'https://llm.example.com/v1',
  fingerprint: 'FINGERPRINT-ONLINE',
}
const MOVED: AiAssistDestination = {
  providerType: 'openai-compatible',
  address: 'https://other.example.net/v1',
  fingerprint: 'FINGERPRINT-MOVED',
}
/** The hub's word on one profile, without which one it is. */
type Told = Omit<AiAssistProfileVerdict, 'model' | 'onlinePermitted'>

const LOCAL: Told = { reach: 'hub-local', destination: AT_HOME, blockedBy: null }
const CLOUD_BLOCKED: Told = {
  reach: 'hub-cloud',
  destination: ONLINE,
  blockedBy: 'cloud-not-allowed',
}
const CLOUD_SERVED: Told = { reach: 'hub-cloud', destination: ONLINE, blockedBy: null }
const GONE: Told = { reach: null, destination: null, blockedBy: 'profile-missing' }
const HOME_WORDS = ['home-questions', 'home-changes']

const SAVED: AiAssistPolicyWriteResult = { status: 'saved' }
const DESTINATION_CHANGED: AiAssistPolicyWriteResult = {
  status: 'refused',
  reason: 'destination-changed',
  models: ['ai:p-cloud'],
}

/** One profile of the hub: what the hub says of it, and whether an online one is allowed. */
function told(id: string, verdict: Told, onlinePermitted = false): AiAssistProfileVerdict {
  return { model: `ai:${id}`, ...verdict, onlinePermitted }
}

/** `first` heads the list for apps; the hub may tell of `others` too, listed or not. */
function view(
  first: string | null,
  verdict: Told | null = null,
  onlinePermitted = false,
  others: readonly AiAssistProfileVerdict[] = [],
  after: readonly string[] = [],
): AiAssistPolicyView {
  const own = first === null || verdict === null ? [] : [told(first, verdict, onlinePermitted)]
  return {
    policy: {
      ...READ_LIMITS,
      automatic: {
        chat: [...(first === null ? [] : [first]), ...after].map((id) => `ai:${id}`),
        'later-ability': ['another-addon:x'],
      },
      features: first === null ? {} : { [`ai:${first}`]: ['home-questions'] },
    },
    verdict: { profiles: [...own, ...others], servedToPeople: verdict?.blockedBy === null },
  }
}

/** The policy a save sends: everything as read, and what the card changed. */
function written(
  from: AiAssistPolicyView,
  chat: readonly string[],
  over: Partial<AiAssistPolicyWrite> = {},
): AiAssistPolicyWrite {
  return {
    ...from.policy,
    automatic: { ...from.policy.automatic, chat: chat.map((id) => `ai:${id}`) },
    onlineDestinations: {},
    ...over,
  }
}
const mayDo = (id: string): Record<string, string[]> => ({ [`ai:${id}`]: HOME_WORDS })

let mockPresence: Presence = 'present'
let mockLlmPresence: Presence = 'present'
let mockProfiles: LinkableInstance[] = []
const mockGetPolicy = vi.fn((): Promise<AiAssistPolicyView> => Promise.resolve(view(null)))
const mockSetPolicy = vi.fn(
  (_p: AiAssistPolicyWrite): Promise<AiAssistPolicyWriteResult> => Promise.resolve(SAVED),
)
const mockSetDefault = vi.fn((): Promise<void> => Promise.resolve())
const mockListProviders = vi.fn((): Promise<readonly LlmProvider[]> => Promise.resolve([]))

interface ErrorBoxProps {
  readonly message: ReactNode
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown, values?: Readonly<Record<string, string>>) =>
      typeof fallback === 'string'
        ? fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values?.[name] ?? '')
        : key,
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
const { appsModelLine, nextAppsPolicy } = await import('../ai-apps-model.helpers')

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
    formValues: { model: `${id}-model`, abilities: [] },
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
    online: true,
    usesYourData: false,
    quota: null,
    quotaState: null,
  }
}

const TEXT_OFF =
  "Off: apps are not served. Turn it on and people's text leaves your home for https://llm.example.com/v1."
const TEXT_ON = "On: people's text leaves your home and goes to https://llm.example.com/v1."
const TEXT_OFF_UNNAMED =
  "Off: apps are not served. Turn it on and people's text leaves your home for an online service."
const TEXT_ON_UNNAMED = "On: people's text leaves your home and goes to an online service."
const TEXT_DESTINATION_UNKNOWN =
  "Where this model sends text cannot be determined, so an online service cannot be allowed: check the model's settings."
/**
 * An online profile the hub names no destination for: an address it cannot read, a provider type
 * it does not know, a node profile with no node. Nothing to allow.
 */
const CLOUD_NOWHERE: Told = { ...CLOUD_BLOCKED, destination: null }
const TEXT_ADDRESS_CHANGED =
  "The model's address has changed, so nothing was saved: check where the text goes and save again."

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
  mockGetPolicy.mockImplementation(() => Promise.resolve(view(null)))
  mockSetPolicy.mockImplementation(() => Promise.resolve(SAVED))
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
    await waitFor(() => expect(screen.getByLabelText(PICKER)).toHaveValue('ai:p-local'))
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

  it('names the address in the same one line, and says "an online service" when the hub has none', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-cloud', CLOUD_SERVED, true)))
    renderCard()
    const line = await screen.findByText(TEXT_ON)
    expect(line.tagName).toBe('P')
    expect(screen.queryByText(TEXT_ON_UNNAMED)).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: SWITCH }))
    expect(screen.getByText(TEXT_OFF)).toBe(line)
  })

  it('falls back to "an online service" for a provider type whose endpoint the hub cannot name', async () => {
    const unnamed = {
      ...CLOUD_SERVED,
      destination: { providerType: 'openai', address: null, fingerprint: 'FINGERPRINT-UNNAMED' },
    }
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-cloud', unnamed, true)))
    renderCard()
    expect(await screen.findByText(TEXT_ON_UNNAMED)).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: SWITCH }))
    expect(screen.getByText(TEXT_OFF_UNNAMED)).toBeTruthy()
  })

  it('an online profile whose address the hub cannot read: the switch cannot be turned on, and one line says why', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-cloud', CLOUD_NOWHERE)))
    renderCard()
    const toggle = await screen.findByRole('switch', { name: SWITCH })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(toggle).toBeDisabled()
    const line = screen.getByText(TEXT_DESTINATION_UNKNOWN)
    expect(line.tagName).toBe('P')
    expect(isBelow(toggle, line)).toBe(true)
    // Not "an online service" with a switch that would be refused, and never "has changed".
    expect(screen.queryByText(TEXT_OFF_UNNAMED)).toBeNull()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.queryByText(TEXT_ADDRESS_CHANGED)).toBeNull()
    expect(mockSetPolicy).not.toHaveBeenCalled()
  })

  it('never draws the fingerprint of a destination', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-cloud', CLOUD_SERVED, true)))
    renderCard()
    await screen.findByText(TEXT_ON)
    expect(document.body.innerHTML).not.toContain('FINGERPRINT')
  })

  it('says a switched-off profile serves nobody', async () => {
    mockProfiles = [profile('p-local', 'Local model', false)]
    mockGetPolicy.mockImplementation(() =>
      Promise.resolve(
        view('p-local', {
          reach: 'hub-local',
          destination: AT_HOME,
          blockedBy: 'profile-disabled',
        }),
      ),
    )
    renderCard()
    expect(
      await screen.findByText('This profile is switched off: apps are not served until it is on.'),
    ).toBeTruthy()
  })

  it('says a provider secret cannot be read: not the "cannot be determined" line, and nothing to turn on', async () => {
    mockProfiles = [profile('p-cloud', 'Cloud model')]
    mockGetPolicy.mockImplementation(() =>
      Promise.resolve(
        view('p-cloud', {
          reach: 'hub-cloud',
          destination: null,
          blockedBy: 'secret-unavailable',
        }),
      ),
    )
    renderCard()
    expect(
      await screen.findByText(/A stored secret of this model's provider cannot be read/),
    ).toBeTruthy()
    expect(screen.queryByText(TEXT_DESTINATION_UNKNOWN)).toBeNull()
    const toggle = screen.getByRole('switch', { name: SWITCH })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(toggle).toBeDisabled()
  })

  it('keeps a stored profile that no longer exists selected and says so', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-gone', GONE)))
    renderCard()
    await waitFor(() => expect(screen.getByLabelText(PICKER)).toHaveValue('ai:p-gone'))
    expect(selectOptionValues(screen.getByLabelText(PICKER))).toContain('ai:p-gone')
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
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'ai:p-local'))
    selectOption(picker, 'ai:p-local')
    expect(mockSetPolicy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenCalledWith(
        written(view(null), ['p-local'], { features: mayDo('p-local') }),
      ),
    )
    // Only the apps policy changed: the purpose defaults are not rewritten.
    expect(mockSetDefault).not.toHaveBeenCalled()
  })

  it('writes None as an empty list, never the empty string', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitFor(() => expect(picker).toHaveValue('ai:p-local'))
    selectOption(picker, '')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenCalledWith(written(view('p-local', LOCAL), [])),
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
      expect(mockSetPolicy).toHaveBeenCalledWith(
        // The destination this page showed next to the switch, and nothing else.
        written(view('p-cloud', CLOUD_BLOCKED), ['p-cloud'], {
          onlineDestinations: { 'ai:p-cloud': ONLINE },
        }),
      ),
    )
  })

  it('a save the hub refused because the address moved: reads again, says so in one line, switch back off', async () => {
    mockGetPolicy
      .mockImplementationOnce(() => Promise.resolve(view('p-cloud', CLOUD_BLOCKED)))
      .mockImplementation(() =>
        Promise.resolve(view('p-cloud', { ...CLOUD_BLOCKED, destination: MOVED })),
      )
    mockSetPolicy.mockImplementation(() => Promise.resolve(DESTINATION_CHANGED))
    renderCard()
    fireEvent.click(await screen.findByRole('switch', { name: SWITCH }))
    expect(screen.queryByText(TEXT_ADDRESS_CHANGED)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(TEXT_ADDRESS_CHANGED)).toBeTruthy()
    expect(mockGetPolicy).toHaveBeenCalledTimes(2)
    // Nothing the administrator has not seen stays armed: the switch is off, in front of the new address.
    expect(screen.getByRole('switch', { name: SWITCH })).toHaveAttribute('aria-checked', 'false')
    expect(
      screen.getByText(/leaves your home for https:\/\/other\.example\.net\/v1\./),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    // Turning it on again is a new decision, sent with the address now shown.
    mockSetPolicy.mockImplementation(() => Promise.resolve(SAVED))
    fireEvent.click(screen.getByRole('switch', { name: SWITCH }))
    expect(screen.queryByText(TEXT_ADDRESS_CHANGED)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenLastCalledWith(
        expect.objectContaining({ onlineDestinations: { 'ai:p-cloud': MOVED } }),
      ),
    )
  })

  it('a refused save whose new read shows an unreadable address says that, never that it changed', async () => {
    mockGetPolicy
      .mockImplementationOnce(() => Promise.resolve(view('p-cloud', CLOUD_BLOCKED)))
      .mockImplementation(() => Promise.resolve(view('p-cloud', CLOUD_NOWHERE)))
    mockSetPolicy.mockImplementation(() => Promise.resolve(DESTINATION_CHANGED))
    renderCard()
    fireEvent.click(await screen.findByRole('switch', { name: SWITCH }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(TEXT_DESTINATION_UNKNOWN)).toBeTruthy()
    expect(screen.queryByText(TEXT_ADDRESS_CHANGED)).toBeNull()
    expect(screen.getByRole('switch', { name: SWITCH })).toBeDisabled()
  })

  it('knows where a pick goes before it is saved, and never carries the permission to it', async () => {
    const other = { ...ONLINE, address: 'https://second.example.org/v1', fingerprint: 'F-SECOND' }
    const read = view('p-cloud', CLOUD_SERVED, true, [
      told('p-local', LOCAL),
      told('p-second', { ...CLOUD_BLOCKED, destination: other }),
    ])
    mockProfiles = [...mockProfiles, profile('p-second', 'Second cloud')]
    mockGetPolicy.mockImplementation(() => Promise.resolve(read))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'ai:p-second'))
    selectOption(picker, 'ai:p-local')
    expect(screen.queryByRole('switch', { name: SWITCH })).toBeNull()
    expect(screen.getByText("People's text stays on your machines.")).toBeTruthy()

    selectOption(picker, 'ai:p-second')
    expect(screen.getByRole('switch', { name: SWITCH })).toHaveAttribute('aria-checked', 'false')
    expect(
      screen.getByText(/leaves your home for https:\/\/second\.example\.org\/v1\./),
    ).toBeTruthy()
    // An online model nobody allowed cannot be saved.
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: SWITCH }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenCalledWith(
        written(read, ['p-second'], {
          features: { ...read.policy.features, ...mayDo('p-second') },
          onlineDestinations: { 'ai:p-second': other },
        }),
      ),
    )
  })

  it('a pick the read says nothing of: one line says so, and it is saved without a destination', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-cloud', CLOUD_SERVED, true)))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'ai:p-local'))
    selectOption(picker, 'ai:p-local')
    expect(screen.getByText('Save to see where the text goes with this profile.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockSetPolicy).toHaveBeenCalledWith(
        expect.objectContaining({ onlineDestinations: {} }),
      ),
    )
  })

  it('a save refused because a model cannot serve says that, not that an address moved', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view(null)))
    mockSetPolicy.mockImplementation(() =>
      Promise.resolve({ status: 'refused', reason: 'ability-off', models: ['ai:p-local'] }),
    )
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'ai:p-local'))
    selectOption(picker, 'ai:p-local')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/a model of the list is gone or does not answer/)).toBeTruthy()
    expect(screen.queryByText(TEXT_ADDRESS_CHANGED)).toBeNull()
  })

  it('discards the pick back to the stored choice without writing', async () => {
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', LOCAL)))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitFor(() => expect(picker).toHaveValue('ai:p-local'))
    selectOption(picker, '')
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.getByLabelText(PICKER)).toHaveValue('ai:p-local'))
    expect(mockSetPolicy).not.toHaveBeenCalled()
  })

  it('shows a refused save and keeps the pick', async () => {
    mockSetPolicy.mockImplementation(() => Promise.reject(new Error('policy store refused')))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'ai:p-local'))
    selectOption(picker, 'ai:p-local')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/policy store refused/)).toBeTruthy()
    expect(screen.getByLabelText(PICKER)).toHaveValue('ai:p-local')
  })
})

describe('Model for apps — a read that fails later', () => {
  /** The older answer is still in the query cache: it must not be drawn, nor saved over. */
  it('withdraws the picker when the read after a save fails', async () => {
    mockGetPolicy
      .mockImplementationOnce(() => Promise.resolve(view(null)))
      .mockImplementation(() => Promise.reject(new Error('store offline')))
    renderCard()
    const picker = await screen.findByLabelText(PICKER)
    await waitForSelectRows(picker, (rows) => rows.some((r) => r.value === 'ai:p-local'))
    selectOption(picker, 'ai:p-local')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/could not read the model for apps/i)).toBeTruthy()
    expect(screen.queryByLabelText(PICKER)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(mockSetPolicy).toHaveBeenCalledTimes(1)
  })
})

describe('nextAppsPolicy', () => {
  const served = view('p-cloud', CLOUD_SERVED, true)

  it('is null when nothing differs from what was read', () => {
    expect(nextAppsPolicy(served, {})).toBeNull()
    expect(nextAppsPolicy(served, { allowOnline: true })).toBeNull()
    expect(nextAppsPolicy(view('p-cloud', CLOUD_BLOCKED), {})).toBeNull()
    expect(nextAppsPolicy(view('p-gone', GONE), {})).toBeNull()
    expect(nextAppsPolicy(view(null), {})).toBeNull()
    // A switch draft left over from before the profile stopped being online is not sent.
    expect(nextAppsPolicy(view('p-local', LOCAL), { allowOnline: true })).toBeNull()
  })

  it('never turns the switch on for an online profile with no destination', () => {
    expect(nextAppsPolicy(view('p-cloud', CLOUD_NOWHERE), { allowOnline: true })).toBeNull()
  })

  it('leaves out a model further down whose free quota is not declared, and says why of the first', () => {
    const NO_QUOTA: Told = { ...CLOUD_SERVED, blockedBy: 'quota-not-declared' }
    const read = view(
      'p-local',
      LOCAL,
      false,
      [told('p-cloud', NO_QUOTA, true), told('p-kept', LOCAL), told('p-new', LOCAL)],
      ['p-cloud', 'p-kept'],
    )
    expect(nextAppsPolicy(read, { model: 'ai:p-new' })?.automatic.chat).toEqual([
      'ai:p-new',
      'ai:p-kept',
    ])
    expect(appsModelLine(view('p-cloud', NO_QUOTA), {}).key).toBe('ai.appsQuotaNotDeclared')
  })

  it('leaves out a model further down that no longer has the ability, which the hub would refuse', () => {
    const NO_CHAT: Told = { ...LOCAL, blockedBy: 'ability-off' }
    const read = view(
      'p-local',
      LOCAL,
      false,
      [told('p-off', NO_CHAT), told('p-kept', LOCAL), told('p-new', LOCAL)],
      ['p-off', 'p-kept'],
    )
    expect(nextAppsPolicy(read, { model: 'ai:p-new' })?.automatic.chat).toEqual([
      'ai:p-new',
      'ai:p-kept',
    ])
  })

  it('switched off, the model leaves the list', () => {
    expect(nextAppsPolicy(served, { allowOnline: false })).toEqual(written(served, []))
  })

  it('the models after the first go back as read, with the destination this read showed', () => {
    const read = view(
      'p-local',
      LOCAL,
      false,
      [told('p-cloud', CLOUD_SERVED, true), told('p-gone', GONE), told('p-new', LOCAL)],
      ['p-cloud', 'p-gone'],
    )
    expect(nextAppsPolicy(read, { model: 'ai:p-new' })).toEqual(
      written(read, ['p-new', 'p-cloud'], {
        features: { ...read.policy.features, ...mayDo('p-new') },
        onlineDestinations: { 'ai:p-cloud': ONLINE },
      }),
    )
    // One that was further down moves up, and keeps what it may do.
    expect(nextAppsPolicy(read, { model: 'ai:p-cloud' })).toEqual(
      written(read, ['p-cloud'], { onlineDestinations: { 'ai:p-cloud': ONLINE } }),
    )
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
          destination: AT_HOME,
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
    mockGetPolicy.mockImplementation(() => Promise.resolve(view('p-local', GONE)))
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
