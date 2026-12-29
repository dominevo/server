/**
 * Personal accounts: who has one and with which provider, a switch that asks before it goes off and
 * names who it stops, and nothing said while the hub has not answered.
 */
import type { AiOwnOverview, LlmProviderCatalogEntry } from '@dominevo/types'
import type { CapabilityPresence } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import i18next from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '../../../i18n/en.json'
import itCatalog from '../../../i18n/it.json'

const EVERYBODY: AiOwnOverview = {
  allowed: true,
  people: [
    { userId: 'u1', name: 'Anna', services: ['anthropic'] },
    { userId: 'u2', name: 'Marco', services: ['openai', 'not-known-here'] },
  ],
}

let overview: () => Promise<AiOwnOverview>
let presence: CapabilityPresence
let client: QueryClient
/** As tRPC writes down what `useCapabilityPresence` asks. */
const PRESENCE_KEY = [
  ['capabilities', 'getCapability'],
  { input: { name: 'ai-assist' }, type: 'query' },
]
const toasts: string[] = []
const setAllowed = vi.fn((_input: { allowed: boolean }): Promise<void> => Promise.resolve())
const CATALOG: readonly Pick<LlmProviderCatalogEntry, 'type' | 'label' | 'iconUrl'>[] = [
  { type: 'anthropic', label: 'Anthropic', iconUrl: '/a.svg' },
  { type: 'openai', label: 'OpenAI', iconUrl: '/o.svg' },
]

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...real,
    pushToast: ({ message }: { message: string }) => void toasts.push(message),
    useCapabilityPresence: () => presence,
    useSystem: () => ({
      trpcClient: {
        llm: { listProviderCatalog: { query: () => Promise.resolve(CATALOG) } },
        aiAssist: {
          getOwnAccountsOverview: { query: () => overview() },
          setOwnAccountsAllowed: { mutate: setAllowed },
        },
      },
    }),
  }
})

const { ConfirmDialogProvider } = await import('@dominevo/ui-library')
const { OwnAccountsCard } = await import('../OwnAccountsCard')

async function show(language: 'en' | 'it' = 'en') {
  const i18n = i18next.createInstance()
  await i18n.use(initReactI18next).init({
    lng: language,
    resources: { en: { translation: en }, it: { translation: itCatalog } },
    interpolation: { escapeValue: false },
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(PRESENCE_KEY, null)
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <ConfirmDialogProvider>
          <OwnAccountsCard />
        </ConfirmDialogProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  )
}
const theSwitch = () => screen.findByRole('switch')

describe('OwnAccountsCard', () => {
  beforeEach(() => {
    overview = async () => EVERYBODY
    presence = 'present'
    toasts.length = 0
    setAllowed.mockReset()
    setAllowed.mockResolvedValue()
  })

  it('has a row per person and provider, by the name the provider has here', async () => {
    await show()
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('true')
    await screen.findByText('Anthropic')
    expect(screen.getAllByText('Marco')).toHaveLength(2)
    expect(screen.getByText('OpenAI')).toBeTruthy()
    expect(screen.getByText('not-known-here')).toBeTruthy()
  })

  it('off asks first, names each person once, and changes nothing on cancel', async () => {
    await show('it')
    fireEvent.click(await theSwitch())
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('Anna e Marco non potranno più usare i loro account')
    expect(dialog.textContent).toContain('Le chiavi restano salvate ma ferme')
    fireEvent.click(within(dialog).getByRole('button', { name: /cancel|annulla/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(setAllowed).not.toHaveBeenCalled()
  })

  it('confirmed, it is off, and shows what the hub says after it', async () => {
    await show()
    fireEvent.click(await theSwitch())
    overview = async () => ({ ...EVERYBODY, allowed: false })
    fireEvent.click(within(await screen.findByRole('dialog')).getByText('Do not allow'))
    await waitFor(async () =>
      expect((await theSwitch()).getAttribute('aria-checked')).toBe('false'),
    )
    expect(setAllowed).toHaveBeenCalledWith({ allowed: false })
    expect(screen.getByText('Anna')).toBeTruthy()
  })

  it('a refusal stays in the dialog, and the switch where it was', async () => {
    setAllowed.mockRejectedValue(new Error('the hub is busy'))
    await show()
    fireEvent.click(await theSwitch())
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByText('Do not allow'))
    await within(dialog).findByText('the hub is busy')
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('true')
  })

  it('on is at once, and says when it was not saved', async () => {
    overview = async () => ({ allowed: false, people: [] })
    setAllowed.mockRejectedValue(new Error('down'))
    await show()
    fireEvent.click(await theSwitch())
    await waitFor(() => expect(toasts).toEqual(['The change was not saved.']))
    expect(setAllowed).toHaveBeenCalledWith({ allowed: true })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('names five people and counts the others', async () => {
    const people = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name) => ({
      userId: name,
      name,
      services: ['openai'],
    }))
    overview = async () => ({ allowed: true, people })
    await show()
    fireEvent.click(await theSwitch())
    expect((await screen.findByRole('dialog')).textContent).toContain(
      'A, B, C, D, E, and 2 other people will',
    )
  })

  it('says that the AI addon is older when it lacks the method, and not that a read failed', async () => {
    overview = async () =>
      Promise.reject(
        new Error(
          "child-cap-dispatch: method 'getOwnAccountsOverview' not found on provider 'ai-assist'",
        ),
      )
    await show()
    await screen.findByText(/need a newer AI addon/)
    expect(screen.queryByText('The personal accounts could not be read.')).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('a read that failed can be tried again', async () => {
    overview = async () => Promise.reject(new Error('down'))
    await show()
    await screen.findByText('The personal accounts could not be read.')
    overview = async () => EVERYBODY
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('true')
  })

  it('a hub that could not say whether it has the assistant is asked again', async () => {
    presence = 'unknown'
    await show()
    await screen.findByText('The personal accounts could not be read.')
    expect(client.getQueryState(PRESENCE_KEY)?.isInvalidated).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(client.getQueryState(PRESENCE_KEY)?.isInvalidated).toBe(true)
  })

  it('says nobody only when the hub answered so, and nothing on a hub without the assistant', async () => {
    overview = () => new Promise(() => undefined)
    const waiting = await show()
    expect(screen.queryByText('Nobody has linked an account yet.')).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
    waiting.unmount()

    overview = async () => Promise.reject(new Error('down'))
    const failed = await show()
    await screen.findByText('The personal accounts could not be read.')
    expect(screen.queryByRole('switch')).toBeNull()
    failed.unmount()

    overview = async () => ({ allowed: true, people: [] })
    const empty = await show()
    await screen.findByText('Nobody has linked an account yet.')
    empty.unmount()

    presence = 'absent'
    expect((await show()).container.textContent).toBe('')
  })
})
