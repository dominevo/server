/**
 * AI -> Profiles. Pinned: nothing is written before Save, a refused or lost save keeps the edits and
 * says why, an online model enters Automatic only with its address on screen, and a read that did
 * not answer is never drawn as "none" (D315).
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { selectOption } from '@dominevo/ui-library/testing'
import { calls, hub, recordOf, resetHub } from './fake-hub'
import { ability, failedTest, localVerdict, onlineVerdict, providerOf, viewOf } from './fixtures'
import { renderOnHub } from './render-on-hub'

vi.mock('react-i18next', async () => (await import('./fake-hub')).translation)
vi.mock('@dominevo/ui-library', async () => ({
  ...(await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')),
  ...(await import('./fake-hub')).hubHooks,
}))

vi.mock('../../../../components/integration-hub/IntegrationActivity', () => ({
  IntegrationActivity: ({ addonId }: { readonly addonId: string }) => (
    <div data-testid="activity">{addonId}</div>
  ),
}))

const { ModelsSection } = await import('../ModelsSection')

const show = (search = '?tab=profiles') => renderOnHub(<ModelsSection />, search)
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const save = (within_: HTMLElement) =>
  fireEvent.click(within(within_).getByRole('button', { name: 'Save' }))
const written = () => calls.setPolicy.mock.calls.at(-1)?.[0]

beforeEach(resetHub)

describe('the models', () => {
  it('draws one that is not read yet as loading, and one that failed as an error, never as none', async () => {
    hub.recordsFail = true
    show()
    expect(screen.getByTestId('ai-models-pending')).toBeInTheDocument()
    expect(await screen.findByText('The models could not be read')).toBeInTheDocument()
    expect(screen.queryByText('No model')).toBeNull()
  })

  it('says there is none only when the hub answered with none', async () => {
    hub.records = []
    show()
    expect(await screen.findByText('No model')).toBeInTheDocument()
    expect(button('Go to Runtimes')).toBeInTheDocument()
  })

  it('keeps the defaults, Automatic and the limit when there is no model', async () => {
    hub.records = []
    hub.policy = viewOf([])
    show()
    expect(await screen.findByText('No model')).toBeInTheDocument()
    expect(await screen.findByText('Automatic')).toBeInTheDocument()
    expect(await screen.findByRole('switch', { name: 'Daily limit per person' })).toBeEnabled()
    expect(await screen.findByLabelText('Default model for text')).toBeInTheDocument()
  })

  it('keeps them when the list failed, and calls no model gone', async () => {
    hub.recordsFail = true
    show()
    expect(await screen.findByText('The models could not be read')).toBeInTheDocument()
    expect(await screen.findByText('The order shows once the models are read.')).toBeVisible()
    expect(screen.queryByText(/a model that is gone/)).toBeNull()
    expect(screen.getByRole('switch', { name: 'Daily limit per person' })).toBeEnabled()
    expect(await screen.findByLabelText('Default model for text')).toBeInTheDocument()
  })

  it('ends with the activity log of what serves them', async () => {
    show()
    const log = await screen.findByTestId('activity')
    expect(log.textContent).not.toBe('')
  })

  it('filters by what a model can do, and says where Automatic asks it', async () => {
    show()
    await screen.findByText('Oak 30', { selector: 'span' })
    await waitFor(() => expect(calls.getPolicy).toHaveBeenCalled())
    fireEvent.click(await screen.findByRole('button', { name: /^Home/ }))
    expect(await screen.findByText('In Automatic')).toBeInTheDocument()
    expect(screen.getByText('No. 1')).toBeInTheDocument()
  })
})

describe('Automatic', () => {
  const open = async (): Promise<HTMLElement> => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Choose' }))
    return screen.findByTestId('ai-automatic-dialog')
  }

  it('leaves an online model out until it is added, with the address it sends to', async () => {
    const dialog = await open()
    expect(within(dialog).queryByTestId('automatic-row-wide')).toBeNull()
    expect(within(dialog).getByText('Sends the text online, through https://wide.example.com/v1')).toBeVisible()
    const add = within(dialog).getAllByRole('button', { name: 'Add' }).at(-1)
    if (add === undefined) throw new Error('no Add button')
    fireEvent.click(add)
    expect(within(dialog).getByTestId('automatic-row-wide')).toBeInTheDocument()
    expect(calls.setPolicy).not.toHaveBeenCalled()
    save(dialog)
    await waitFor(() => expect(calls.setPolicy).toHaveBeenCalledTimes(1))
    expect(written()).toMatchObject({
      automatic: { chat: ['ai:oak', 'ai:wide'] },
      onlineDestinations: { 'ai:wide': { address: 'https://wide.example.com/v1' } },
      runsPerMinute: 7,
    })
    await waitFor(() => expect(screen.queryByTestId('ai-automatic-dialog')).toBeNull())
  })

  it('names no address of a model it took no yes for', async () => {
    hub.policy = viewOf([localVerdict('oak'), onlineVerdict('birch'), onlineVerdict('wide')], {
      automatic: { chat: ['ai:oak'] },
    })
    const dialog = await open()
    save(dialog)
    await waitFor(() => expect(calls.setPolicy).toHaveBeenCalledTimes(1))
    expect(written()?.onlineDestinations).toEqual({})
  })

  it('shows where a forwarded model of a home server sends the text, before it is added', async () => {
    hub.policy = viewOf([localVerdict('oak'), onlineVerdict('birch'), onlineVerdict('wide')], {
      automatic: { chat: ['ai:oak'] },
    })
    const dialog = await open()
    expect(within(dialog).getByText('Sends the text online, through https://birch.example.com/v1')).toBeVisible()
    expect(within(dialog).getAllByText('Paid')).toHaveLength(2)
  })

  it('cannot take in a model before the hub said where it runs', async () => {
    hub.policy = viewOf([localVerdict('oak'), onlineVerdict('wide')], {
      automatic: { chat: ['ai:oak'] },
    })
    const dialog = await open()
    const [birch] = within(dialog).getAllByRole('button', { name: 'Add' })
    expect(birch).toBeDisabled()
    expect(within(dialog).getByText(/Not known yet whether its text leaves/)).toBeVisible()
  })

  it('keeps an unsaved order through a poll that failed', async () => {
    const client = show()
    fireEvent.click(await screen.findByRole('button', { name: 'Choose' }))
    const dialog = await screen.findByTestId('ai-automatic-dialog')
    const [add] = within(dialog).getAllByRole('button', { name: 'Add' })
    if (add === undefined) throw new Error('no Add button')
    fireEvent.click(add)
    hub.recordsFail = true
    hub.policy = 'failed'
    await act(async () => {
      await client.invalidateQueries()
    })
    expect(await screen.findByText('The models could not be read')).toBeInTheDocument()
    expect(within(dialog).getByTestId('automatic-row-birch')).toBeInTheDocument()
    expect(dialog).toBeInTheDocument()
  })

  it('never draws the fingerprint of an address', async () => {
    const dialog = await open()
    expect(dialog.textContent).not.toContain('print-')
  })

  it('starts over from the list of now when somebody changed it, and brings nobody back', async () => {
    hub.policy = viewOf([localVerdict('oak'), localVerdict('birch'), onlineVerdict('wide')], {
      automatic: { chat: ['ai:oak', 'ai:birch'] },
    })
    const client = show()
    fireEvent.click(await screen.findByRole('button', { name: 'Choose' }))
    const dialog = await screen.findByTestId('ai-automatic-dialog')
    // Another administrator takes one out, and the page reads the policy again before Save.
    hub.policy = {
      ...viewOf([localVerdict('oak'), localVerdict('birch'), onlineVerdict('wide')], {
        automatic: { chat: ['ai:oak'] },
        features: { 'ai:wide': ['home-questions'] },
      }),
      revision: 'r2',
    }
    await act(async () => {
      await client.invalidateQueries()
    })
    // The later read is on screen, and the order is still the one being edited.
    await within(dialog).findByText(/Home data goes online too/)
    expect(within(dialog).getByTestId('automatic-row-birch')).toBeInTheDocument()
    save(dialog)
    expect(await within(dialog).findByText(/someone changed these settings/)).toBeVisible()
    expect(within(dialog).queryByTestId('automatic-row-birch')).toBeNull()
    save(dialog)
    await waitFor(() => expect(screen.queryByTestId('ai-automatic-dialog')).toBeNull())
    expect(written()).toMatchObject({ automatic: { chat: ['ai:oak'] }, revision: 'r2' })
  })

  it('says that home data goes online too, for a model that had the home', async () => {
    hub.policy = viewOf([localVerdict('oak'), localVerdict('birch'), onlineVerdict('wide')], {
      automatic: { chat: ['ai:oak'] },
      features: { 'ai:oak': ['home-questions'], 'ai:wide': ['home-questions'] },
    })
    const dialog = await open()
    // Only for the one online, not for the one at home.
    expect(within(dialog).getAllByText(/Home data goes online too/)).toHaveLength(1)
  })

  it('stays open with the reason when an address moved meanwhile', async () => {
    calls.setPolicy.mockResolvedValueOnce({
      status: 'refused',
      reason: 'destination-changed',
      models: ['ai:wide'],
    })
    const dialog = await open()
    save(dialog)
    expect(await within(dialog).findByText(/Wide Horizon sends the text to another/)).toBeVisible()
  })

  it('cannot take in a model whose key cannot be read', async () => {
    hub.records = [recordOf('oak', 'Oak 30', 'home'), recordOf('wide', 'Wide Horizon', 'cloud')]
    hub.policy = viewOf(
      [localVerdict('oak'), onlineVerdict('wide', { blockedBy: 'secret-unavailable' })],
      { automatic: { chat: ['ai:oak'] } },
    )
    const dialog = await open()
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled()
  })

  it('offers no choice while the policy is pending, and an error when it failed', async () => {
    hub.policy = 'pending'
    show()
    expect(await screen.findByTestId('ai-policy-pending')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose' })).toBeNull()
    expect(screen.queryByText('Online models')).toBeNull()
  })

  it('says that the policy was not read, and offers no choice', async () => {
    hub.policy = 'failed'
    show()
    expect(await screen.findByText(/Could not read what people are served with/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Choose' })).toBeNull()
    expect(screen.queryByText(/No model: it does not show/)).toBeNull()
  })

  it('is not there on a hub with no assistant', async () => {
    hub.assistant = 'absent'
    show()
    await screen.findByText('Oak 30', { selector: 'span' })
    expect(screen.queryByText('Automatic')).toBeNull()
    expect(calls.getPolicy).not.toHaveBeenCalled()
  })

  it('reads the policy again when a model changed', async () => {
    const client = show()
    await screen.findByRole('button', { name: 'Choose' })
    const before = calls.getPolicy.mock.calls.length
    hub.records = hub.records.map((one) => (one.id === 'oak' ? { ...one, enabled: false } : one))
    await act(async () => {
      await client.invalidateQueries()
    })
    // One from the invalidation itself, one because the models it judges are others.
    await waitFor(() => expect(calls.getPolicy.mock.calls.length).toBeGreaterThan(before + 1))
  })
})

describe('online models', () => {
  it('has no limit until one is set, and sets it with Save', async () => {
    show()
    const limit = await screen.findByRole('switch', { name: 'Daily limit per person' })
    expect(limit).not.toBeChecked()
    fireEvent.click(limit)
    fireEvent.change(screen.getByLabelText('Units per day'), { target: { value: '20000' } })
    expect(calls.setPolicy).not.toHaveBeenCalled()
    fireEvent.click(button('Save'))
    await waitFor(() => expect(calls.setPolicy).toHaveBeenCalledTimes(1))
    expect(written()).toMatchObject({ dailyTokensPerPerson: 20000 })
  })

  it('does not save a limit the hub would refuse', async () => {
    show()
    fireEvent.click(await screen.findByRole('switch', { name: 'Daily limit per person' }))
    fireEvent.change(screen.getByLabelText('Units per day'), { target: { value: '12' } })
    expect(screen.getByText('The daily limit is a whole number from 1000 up.')).toBeVisible()
    expect(button('Save')).toBeDisabled()
  })

  it('gives the home to one online model, and leaves the others as they are', async () => {
    show()
    fireEvent.click(await screen.findByRole('switch', { name: 'Home data to Wide Horizon' }))
    fireEvent.click(button('Save'))
    await waitFor(() => expect(calls.setPolicy).toHaveBeenCalledTimes(1))
    expect(written()?.features).toEqual({
      'ai:oak': ['home-questions', 'home-changes'],
      'ai:wide': ['home-questions'],
    })
  })

  it('a limit saved on an older page gives back no permission, and is kept for the next Save', async () => {
    show()
    fireEvent.click(await screen.findByRole('switch', { name: 'Daily limit per person' }))
    hub.policy = {
      ...viewOf([localVerdict('oak'), localVerdict('birch'), onlineVerdict('wide')], {
        automatic: { chat: ['ai:oak'] },
      }),
      revision: 'r2',
    }
    fireEvent.click(button('Save'))
    expect(await screen.findByText(/someone changed these settings/)).toBeVisible()
    fireEvent.click(button('Save'))
    await waitFor(() => expect(calls.setPolicy).toHaveBeenCalledTimes(2))
    expect(written()).toMatchObject({ revision: 'r2', features: {}, dailyTokensPerPerson: 50000 })
  })

  it('keeps the edit and says why when the hub does not answer', async () => {
    calls.setPolicy.mockRejectedValueOnce(new Error('gone'))
    show()
    const allow = await screen.findByRole('switch', { name: 'Home data to Wide Horizon' })
    fireEvent.click(allow)
    fireEvent.click(button('Save'))
    expect(await screen.findByText(/Not saved: the hub did not answer/)).toBeVisible()
    expect(allow).toBeChecked()
  })
})

describe('one model', () => {
  const open = async (id: string): Promise<HTMLElement> => {
    show(`?tab=profiles&instance=ai:${id}`)
    return screen.findByTestId('ai-model-dialog')
  }

  it('gives a test, not a switch, to a function never proved or proved wrong', async () => {
    hub.records = [
      recordOf('birch', 'Birch 14', 'home', [
        ability('chat', { on: false, test: failedTest }),
        ability('pictures', { origin: 'declared', on: false }),
      ]),
    ]
    const dialog = await open('birch')
    expect(within(dialog).queryByRole('switch', { name: 'Photos' })).toBeNull()
    expect(within(dialog).queryByRole('switch', { name: 'Chat' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Test Photos' })).toBeEnabled()
    expect(within(dialog).getByRole('button', { name: 'Test Chat' })).toBeEnabled()
    expect(within(dialog).getByText('Not tested yet')).toBeVisible()
  })

  it('saves functions and home together, and only then', async () => {
    const dialog = await open('oak')
    fireEvent.click(await within(dialog).findByRole('switch', { name: 'Home' }))
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Chat' }))
    // Who may not read the home proposes no change in it.
    expect(within(dialog).getByRole('switch', { name: 'Changes' })).not.toBeChecked()
    expect(calls.declareAbility).not.toHaveBeenCalled()
    save(dialog)
    await waitFor(() => expect(calls.setPolicy).toHaveBeenCalledTimes(1))
    expect(calls.declareAbility).toHaveBeenCalledWith({
      addonId: 'ai',
      profileId: 'oak',
      ability: 'chat',
      on: false,
    })
    expect(written()?.features['ai:oak']).toEqual([])
    await waitFor(() => expect(screen.queryByTestId('ai-model-dialog')).toBeNull())
  })

  it('takes chat and home away together from a model of the list, the home first', async () => {
    const dialog = await open('oak')
    fireEvent.click(await within(dialog).findByRole('switch', { name: 'Home' }))
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Chat' }))
    // As the hub: once chat is off the record says so.
    calls.declareAbility.mockImplementationOnce(async (i) => {
      hub.records = hub.records.map((one) =>
        one.id === 'oak' ? recordOf('oak', 'Oak 30', 'home', [ability('chat', { on: i.on })]) : one,
      )
      return { status: 'saved', state: ability('chat', { on: i.on }) }
    })
    save(dialog)
    await waitFor(() => expect(screen.queryByTestId('ai-model-dialog')).toBeNull())
    expect(written()?.features['ai:oak']).toEqual([])
    const [policyAt] = calls.setPolicy.mock.invocationCallOrder
    const [chatAt] = calls.declareAbility.mock.invocationCallOrder
    expect(policyAt).toBeLessThan(chatAt ?? 0)
  })

  it('says where it runs, what is missing, and what its service answers', async () => {
    hub.providers = [providerOf('home', { providerConfig: { nodeId: 'node-1' } })]
    hub.records = [{ ...recordOf('oak', 'Oak 30', 'home'), configured: false }]
    calls.testInstance.mockResolvedValueOnce({
      success: false,
      status: 'rejected',
      error: 'model oak-30 not found',
    })
    const dialog = await open('oak')
    expect(await within(dialog).findByText('Attic box')).toBeVisible()
    expect(within(dialog).getByText(/Missing: a complete provider/)).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check connection' }))
    expect(await within(dialog).findByText(/model oak-30 not found/)).toBeVisible()
    expect(calls.testInstance).toHaveBeenCalledWith({ addonId: 'ai', id: 'oak', values: {} })
  })

  it.each([
    ['online', onlineVerdict('wide')],
    ['not known to be at home', undefined],
  ])('asks before it checks a model that is %s', async (_state, verdict) => {
    hub.policy = viewOf(verdict === undefined ? [] : [verdict])
    const dialog = await open('wide')
    const check = within(dialog).getByRole('button', { name: 'Check connection' })
    fireEvent.click(check)
    const question = await screen.findByText('Test an online model?')
    expect(calls.testInstance).not.toHaveBeenCalled()
    fireEvent.click(button('Cancel'))
    await waitFor(() => expect(question).not.toBeInTheDocument())
    expect(calls.testInstance).not.toHaveBeenCalled()
    fireEvent.click(check)
    await screen.findByText('Test an online model?')
    fireEvent.click((await screen.findAllByRole('button', { name: 'Test' })).at(-1) ?? dialog)
    await waitFor(() => expect(calls.testInstance).toHaveBeenCalledTimes(1))
  })

  it('restarts what serves a model at home, after a question, and offers it for no online one', async () => {
    const dialog = await open('oak')
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Restart' }))
    expect(calls.restart).not.toHaveBeenCalled()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Restart' })).at(-1) ?? dialog)
    await waitFor(() => expect(calls.restart).toHaveBeenCalledWith({ addonId: 'ai' }))
  })

  it('offers no restart for an online model', async () => {
    const dialog = await open('wide')
    await within(dialog).findByText('https://wide.example.com/v1')
    expect(within(dialog).queryByRole('button', { name: 'Restart' })).toBeNull()
  })

  it('reads the providers again with the models: what one rests on follows them', async () => {
    const dialog = await open('wide')
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Photos' }))
    hub.providers = hub.providers.map((one) => ({
      ...one,
      quotaState: { resting: one.id === 'cloud', restingUntil: null, observed: [], windows: [] },
    }))
    save(dialog)
    expect(await screen.findByText('Resting: quota used up')).toBeVisible()
  })

  it('stays open with the reason when the hub wants a test first', async () => {
    calls.declareAbility.mockResolvedValueOnce({ status: 'refused', reason: 'test-needed' })
    const dialog = await open('wide')
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Photos' }))
    save(dialog)
    expect(await within(dialog).findByText(/only after its test passes/)).toBeVisible()
  })

  it('does not decide the home of an online model here', async () => {
    const dialog = await open('wide')
    expect(await within(dialog).findByRole('switch', { name: 'Home' })).toBeDisabled()
  })

  it('names the defaults a model is used by before it is deleted', async () => {
    calls.getDefaults.mockResolvedValue([
      { selector: { consumer: 'package-confirm' }, profileId: 'oak' },
    ])
    const dialog = await open('oak')
    await waitFor(() => expect(calls.getDefaults).toHaveBeenCalled())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/default for: package-confirm/)).toBeVisible()
    expect(calls.deleteInstance).not.toHaveBeenCalled()
  })

  it('does not call the defaults unused when they were not read', async () => {
    calls.getDefaults.mockRejectedValue(new Error('no answer'))
    const dialog = await open('oak')
    await screen.findByText(/Could not read the defaults/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/Whether it is a default is not known/)).toBeVisible()
  })
})

describe('a model by hand', () => {
  const NAME = 'Name of the model on the server'
  const open = async (): Promise<HTMLElement> => {
    show('?tab=profiles&instance-new=1')
    const dialog = await screen.findByTestId('ai-add-model-dialog')
    return dialog
  }
  const read = (dialog: HTMLElement, name: string): void => {
    fireEvent.change(within(dialog).getByLabelText(NAME), { target: { value: name } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Read' }))
  }

  it('is saved with what its server says, and nothing is declared twice', async () => {
    const dialog = await open()
    read(dialog, 'sees')
    expect(await within(dialog).findByText('The server says so')).toBeVisible()
    hub.records = [
      ...hub.records,
      recordOf('new', 'Sees 7', 'home', [ability('chat'), ability('pictures')]),
    ]
    save(dialog)
    await waitFor(() =>
      expect(calls.createInstance).toHaveBeenCalledWith({
        addonId: 'ai',
        name: 'Sees 7',
        kind: 'llm-profile',
        values: { providerId: 'home', model: 'sees' },
      }),
    )
    await waitFor(() => expect(screen.queryByTestId('ai-add-model-dialog')).toBeNull())
    expect(calls.declareAbility).not.toHaveBeenCalled()
  })

  it('declares what the administrator says when its server does not', async () => {
    const dialog = await open()
    read(dialog, 'quiet')
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'Photos: it can' }))
    // Chat too: nobody vouches for it.
    expect(within(dialog).getAllByText('Goes on when its test passes')).toHaveLength(2)
    save(dialog)
    await waitFor(() =>
      expect(calls.declareAbility).toHaveBeenCalledWith({
        addonId: 'ai',
        profileId: 'new',
        ability: 'pictures',
        on: true,
      }),
    )
  })

  it('is saved with its functions off when its server does not answer', async () => {
    calls.listModels.mockResolvedValue({ ok: false, code: 'network', message: 'connect ETIMEDOUT' })
    const dialog = await open()
    read(dialog, 'quiet')
    expect(await within(dialog).findByText('The server does not answer')).toBeVisible()
    expect(dialog.textContent).not.toContain('ETIMEDOUT')
    // As the hub: the table knows this one, and switches its chat on.
    hub.records = [...hub.records, recordOf('new', 'quiet', 'home')]
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save without functions' }))
    await waitFor(() =>
      expect(calls.declareAbility).toHaveBeenCalledWith(
        expect.objectContaining({ ability: 'chat', on: false }),
      ),
    )
  })

  const askHome = async (reach: 'home' | 'online'): Promise<void> => {
    const dialog = await open()
    read(dialog, 'sees')
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'Home: it can' }))
    hub.records = [...hub.records, recordOf('new', 'Sees 7', 'home')]
    const verdict = reach === 'home' ? localVerdict('new') : onlineVerdict('new')
    hub.policy = viewOf([localVerdict('oak'), verdict], { automatic: { chat: ['ai:oak'] } })
    save(dialog)
    await waitFor(() => expect(screen.queryByTestId('ai-add-model-dialog')).toBeNull())
  }

  it('is given the home once the hub said that it runs at home', async () => {
    await askHome('home')
    expect(written()?.features).toMatchObject({ 'ai:new': ['home-questions'] })
  })

  it('is not given the home when the hub says that this one is online', async () => {
    await askHome('online')
    expect(calls.setPolicy).not.toHaveBeenCalled()
  })

  it('offers the home for a server that also has an online model, not for a vendor', async () => {
    hub.providers = [providerOf('home', { online: true }), ...hub.providers.slice(1)]
    const dialog = await open()
    read(dialog, 'sees')
    expect(await within(dialog).findByRole('checkbox', { name: 'Home: it can' })).toBeVisible()
    selectOption(within(dialog).getByRole('combobox', { name: 'Where it runs' }), 'cloud')
    read(dialog, 'sees')
    await within(dialog).findByText('The server says so')
    expect(within(dialog).queryByRole('checkbox', { name: 'Home: it can' })).toBeNull()
  })

  it('keeps what was typed when the first model of the hub appears', async () => {
    hub.records = []
    const client = show('?tab=profiles&instance-new=1')
    const dialog = await screen.findByTestId('ai-add-model-dialog')
    fireEvent.change(await within(dialog).findByLabelText(NAME), { target: { value: 'half-ty' } })
    hub.records = [recordOf('oak', 'Oak 30', 'home')]
    await act(async () => {
      await client.invalidateQueries()
    })
    await screen.findByText('Oak 30', { selector: 'span' })
    expect(screen.getByLabelText(NAME)).toHaveValue('half-ty')
  })

  it('stays open with the reason when the hub refuses the record', async () => {
    calls.createInstance.mockRejectedValueOnce(new Error('no room for it'))
    const dialog = await open()
    read(dialog, 'sees')
    await within(dialog).findByText('The server says so')
    save(dialog)
    expect(await within(dialog).findByText(/no room for it/)).toBeVisible()
  })
})
