/** The condition on a service value, drawn from what an invented service declares. */
import type { ServiceIsLeaf } from '@dominevo/types'
import { selectOption } from '@dominevo/ui-library/testing'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { door, doorClient, openDoor } from './service-world'

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return { ...actual, useSystem: () => ({ trpcClient: doorClient }), useMissingDeviceIds: () => [] }
})

import i18n from '../../../../i18n/index'
import { WhenLeafRow } from '../WhenLeafRow'

const HIGH: ServiceIsLeaf = {
  kind: 'service-is',
  ref: { service: 'tides', item: 'cove', value: 'sea.level', args: { when: 'tomorrow' } },
  operator: 'gt',
  value: 3,
  unit: 'm',
}
const NEW: ServiceIsLeaf = {
  kind: 'service-is',
  ref: { service: '', value: '' },
  operator: 'eq',
  value: '',
}

const onChange = vi.fn()
beforeEach(() => {
  onChange.mockReset()
  openDoor()
})

function row(leaf: ServiceIsLeaf): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <WhenLeafRow
        leaf={leaf}
        devices={[]}
        context="guard"
        underNot={false}
        toneClass=""
        onNegate={null}
        onChange={onChange}
        onRemove={vi.fn()}
      />
    </QueryClientProvider>,
  )
}
const box = (name: string): Promise<HTMLElement> => screen.findByRole('combobox', { name })
const trouble = async (): Promise<string | null> =>
  (await screen.findByTestId('service-value-trouble')).textContent

describe('a row on a service value', () => {
  it('is drawn in the words of the service, and opening it changes nothing', async () => {
    row(HIGH)
    expect(await screen.findByText('Blue cove')).toBeTruthy()
    expect((await box('Service')).textContent).toContain('Tides')
    expect((await box('What')).textContent).toContain('Sea level')
    expect((await box('When')).textContent).toContain('Tomorrow')
    expect(screen.getByRole('textbox', { name: 'Value' })).toHaveProperty('value', '3')
    expect((await screen.findByTestId('service-value-now')).textContent).toMatch(/^Now: 2/)
    expect(screen.queryByTestId('service-value-trouble')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('says that a value nobody can read does not let it pass', () => {
    row(HIGH)
    expect(screen.getByText(i18n.t('automation.serviceIs.unknownHelp'))).toBeTruthy()
  })

  it('a new one asks for the service first, then starts from what the value can say', async () => {
    row(NEW)
    selectOption(await box('Service'), 'tides')
    expect(onChange).toHaveBeenLastCalledWith({
      ...NEW,
      ref: { service: 'tides', value: '' },
    })
    expect(screen.queryByRole('combobox', { name: 'What' })).toBeNull()
  })

  it('a picked value brings its own comparison', async () => {
    row(HIGH)
    selectOption(await box('What'), 'moon')
    expect(onChange).toHaveBeenLastCalledWith({
      kind: 'service-is',
      ref: { service: 'tides', item: 'cove', value: 'moon' },
      operator: 'eq',
      value: 'new',
    })
  })

  it('the unit, the argument and the comparison are each kept with the rest', async () => {
    row(HIGH)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Value' }), {
      target: { value: '5' },
    })
    expect(onChange).toHaveBeenLastCalledWith({ ...HIGH, value: 5, unit: 'm' })
    selectOption(await box('When'), 'today')
    expect(onChange).toHaveBeenLastCalledWith({
      ...HIGH,
      ref: { ...HIGH.ref, args: { when: 'today' } },
    })
  })

  it('how long it held stays with the value, and goes with another one', async () => {
    const held = { ...HIGH, for: { ms: 60_000, mode: 'held' as const } }
    row(held)
    selectOption(await box('When'), 'today')
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ for: held.for }))
    selectOption(await box('What'), 'boats')
    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty('for')
  })

  it('a yes or no is asked in the words of the service', async () => {
    const { unit: _unit, ...rest } = HIGH
    const { args: _args, ...ref } = HIGH.ref
    row({ ...rest, ref: { ...ref, value: 'rising' }, operator: 'eq', value: true })
    selectOption(await box('Value'), 'false')
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ value: false }))
  })

  it('an automation is not offered the item of a person', async () => {
    row(HIGH)
    await screen.findByText('Blue cove')
    fireEvent.click(await box('Harbour'))
    expect(screen.getAllByText('Blue cove').length).toBeGreaterThan(0)
    expect(screen.queryByText('My pier')).toBeNull()
  })
})

describe('a service that cannot be asked is never "none"', () => {
  it.each([
    ['service-silent', { services: [], complete: false, unavailable: ['tides'] }],
    ['service-gone', { services: [], complete: true, unavailable: [] }],
  ])('%s: the stored comparison is still read', async (reason, answer) => {
    door.describe.mockResolvedValue(answer)
    row(HIGH)
    expect(await trouble()).toBe(i18n.t(`automation.serviceIs.trouble.${reason}`))
    expect(screen.getByText(/tides · cove · sea\.level/)).toBeTruthy()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('a question that fails says so', async () => {
    door.describe.mockRejectedValue(new Error('no'))
    row(NEW)
    expect(await trouble()).toBe(i18n.t('automation.serviceIs.trouble.catalog-failed'))
  })

  it.each([
    ['items-failed', { items: null, reason: 'read-failed' }],
    ['item-gone', { items: [] }],
  ])('%s: the stored item is kept', async (reason, answer) => {
    door.listItems.mockResolvedValue(answer)
    row(HIGH)
    expect(await trouble()).toBe(i18n.t(`automation.serviceIs.trouble.${reason}`))
    expect((await box('Harbour')).textContent).toContain('cove')
    expect(door.read).not.toHaveBeenCalled()
  })

  it('a value nobody knows now says why', async () => {
    door.read.mockResolvedValue({
      answers: [
        {
          value: null,
          quantity: null,
          display: null,
          asOfMs: null,
          freshUntilMs: null,
          reason: 'expired',
        },
      ],
    })
    row(HIGH)
    expect((await screen.findByTestId('service-value-now')).textContent).toBe(
      i18n.t('automation.serviceIs.unknown.expired'),
    )
  })
})

it('a list of numbers can be typed with its commas', async () => {
  const { unit: _unit, ...rest } = HIGH
  row({ ...rest, operator: 'in', value: [3] })
  const input = await screen.findByDisplayValue('3')
  fireEvent.change(input, { target: { value: '3,' } })
  expect(input).toHaveProperty('value', '3,')
  fireEvent.change(input, { target: { value: '3, 4' } })
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ value: [3, 4] }))
})

it('a number written by hand in a unit is read, not edited', () => {
  row({ ...HIGH, value: { value: 9, unit: 'ft' } })
  expect(screen.getByText(/sea\.level.*9 ft/)).toBeTruthy()
  expect(screen.queryByTestId('service-value-fields')).toBeNull()
})
