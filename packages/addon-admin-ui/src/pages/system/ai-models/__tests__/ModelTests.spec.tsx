/**
 * AI -> Test. Pinned: a test without an answer changes nothing of the function, an online model is
 * asked for a yes first, Stop starts no other test, and tests asked by another tab start once.
 */
import type { LlmRunAbilityTestResult } from '@dominevo/types'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { calls, hub, recordOf, resetHub } from './fake-hub'
import { ability, failedTest, passedTest } from './fixtures'
import { renderOnHub } from './render-on-hub'

vi.mock('react-i18next', async () => (await import('./fake-hub')).translation)
vi.mock('@dominevo/ui-library', async () => ({
  ...(await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')),
  ...(await import('./fake-hub')).hubHooks,
}))

const { ModelTests } = await import('../ModelTests')

const show = (id: string, state?: unknown) =>
  renderOnHub(<ModelTests />, `?tab=test&model=ai:${id}`, state)
const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(await screen.findByRole('button', { name }))
}
const askedAbilities = () => calls.runAbilityTest.mock.calls.map(([i]) => i.ability)

beforeEach(resetHub)

describe('the tests of a model', () => {
  it('runs one per function, one after the other', async () => {
    show('oak')
    await press('Test all')
    await waitFor(() => expect(askedAbilities()).toEqual(['chat', 'pictures']))
    expect(calls.runAbilityTest).toHaveBeenCalledWith({
      addonId: 'ai',
      profileId: 'oak',
      ability: 'chat',
    })
  })

  it('draws a figure only where there is one', async () => {
    hub.records = [
      recordOf('oak', 'Oak 30', 'home', [
        ability('chat', { origin: 'tested', test: passedTest }),
        ability('pictures', { on: false, test: failedTest }),
      ]),
    ]
    show('oak')
    expect(await screen.findByText('Passed')).toBeVisible()
    expect(screen.getByText('It answered wrong')).toBeVisible()
    expect(screen.getByText('1.8 s')).toBeVisible()
  })

  it('stops when the machine is off, and leaves the function on as it was', async () => {
    calls.runAbilityTest.mockResolvedValue({ status: 'refused', reason: 'unreachable' })
    show('oak')
    await press('Test all')
    expect(await screen.findByText('Oak 30 does not answer')).toBeVisible()
    expect(askedAbilities()).toEqual(['chat'])
    expect(screen.getByText('No outcome')).toBeVisible()
    expect(screen.getByText('On')).toBeVisible()
    expect(screen.queryByText('Failed')).toBeNull()
  })

  it('says that the outcome is not known when the hub is silent', async () => {
    calls.runAbilityTest.mockRejectedValue(new Error('gone'))
    show('oak')
    await press('Test all')
    expect((await screen.findAllByText(/outcome is not known/)).length).toBeGreaterThan(0)
  })

  it('starts no other test after Stop', async () => {
    let end: (answer: LlmRunAbilityTestResult) => void = () => {}
    calls.runAbilityTest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          end = resolve
        }),
    )
    show('oak')
    await press('Test all')
    await press('Stop')
    expect(screen.getByRole('button', { name: 'Stops after this one' })).toBeDisabled()
    await act(async () => {
      end({ status: 'done', test: passedTest, state: ability('chat', { test: passedTest }) })
    })
    await screen.findByRole('button', { name: /Test all/ })
    expect(askedAbilities()).toEqual(['chat'])
  })

  it('asks before it sends anything to an online model', async () => {
    show('wide')
    await press('Test all')
    expect(await screen.findByText('Test an online model?')).toBeVisible()
    expect(calls.runAbilityTest).not.toHaveBeenCalled()
    await press('Cancel')
    await waitFor(() => expect(screen.queryByText('Test an online model?')).toBeNull())
    expect(calls.runAbilityTest).not.toHaveBeenCalled()
    await press('Test all')
    await press('Test')
    await waitFor(() => expect(askedAbilities()).toEqual(['chat', 'pictures']))
    expect(calls.runAbilityTest).toHaveBeenLastCalledWith(
      expect.objectContaining({ confirmOnline: true }),
    )
  })

  it('starts once the tests another tab asked for', async () => {
    show('birch', { startTests: ['pictures'] })
    await waitFor(() => expect(askedAbilities()).toEqual(['pictures']))
    await screen.findByRole('button', { name: /Test all/ })
    expect(askedAbilities()).toEqual(['pictures'])
  })

  it('chooses no other model when the one named is not there', async () => {
    show('gone')
    expect(await screen.findByRole('button', { name: 'Test all' })).toBeDisabled()
    expect(screen.queryByText('Function on')).toBeNull()
  })

  it('turns a function on that passed, and says why when the hub refuses', async () => {
    hub.records = [
      recordOf('oak', 'Oak 30', 'home', [
        ability('chat'),
        ability('pictures', { origin: 'tested', on: false, test: passedTest }),
      ]),
    ]
    calls.declareAbility.mockResolvedValueOnce({ status: 'refused', reason: 'test-needed' })
    show('oak')
    await press('Turn on')
    expect(calls.declareAbility).toHaveBeenCalledWith({
      addonId: 'ai',
      profileId: 'oak',
      ability: 'pictures',
      on: true,
    })
    expect(await screen.findByText(/only after its test passes/)).toBeVisible()
  })

  it('never draws a list that was not read as no model', async () => {
    hub.recordsFail = true
    show('oak')
    expect(await screen.findByText('The models could not be read')).toBeVisible()
    expect(screen.queryByText('No model to test')).toBeNull()
  })
})
