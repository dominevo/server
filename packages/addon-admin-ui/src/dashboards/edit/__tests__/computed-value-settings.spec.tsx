/** Writing a computed value: its result is seen before it is kept, and only admins say of what. */
import { ConfirmDialogProvider, type DeviceValuePickerMultiProps } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { render } from '../../__fixtures__/in-host'
import { START_VALUE } from '../value-draft'
import { type WidgetChange, WidgetSettings, type WidgetSettingsProps } from '../WidgetSettings'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

const power = (deviceId: number) => ({ deviceId, cap: 'power-meter', path: 'power' })
const hub = vi.hoisted(() => ({ resolve: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({ deviceTiles: { resolveWidgets: { query: hub.resolve } } }),
  useLiveEvent: () => undefined,
  useDeviceManagerSearch: () => ({
    data: {
      items: [1, 2].map((id) => ({
        id,
        name: `Plug ${id}`,
        values: [{ ...power(id), label: 'Power', reading: '1', quantity: 'power' }],
      })),
      missingIds: [],
    },
  }),
  useDeviceManagerListAreas: () => ({ isError: false, data: [] }),
  // The picker has its own specs: here it is what it gives back.
  DeviceValuePicker: ({ value, onChange }: DeviceValuePickerMultiProps) => (
    <button
      type="button"
      onClick={() => onChange([...value, power(value.length + 1)])}
    >{`${value.length} picked`}</button>
  ),
}))

interface Asked {
  readonly items: readonly { widgetId: string; config: Record<string, unknown> }[]
}
const answerWith = (over: object): void =>
  void hub.resolve.mockImplementation(async ({ items }: Asked) => ({
    unchanged: false,
    revision: JSON.stringify(items),
    widgets: items.map(({ widgetId }) => ({
      kind: 'value',
      widgetId,
      value: 1.84,
      unit: 'kW',
      baseUnit: 'W',
      decimals: 2,
      tone: 'normal',
      used: 2,
      total: 2,
      ...over,
    })),
    watch: [],
  }))
beforeEach(() => {
  hub.resolve.mockReset()
  answerWith({})
})
afterEach(cleanup)

const SUM = {
  op: 'sum',
  inputs: [
    { name: 'a', ...power(1) },
    { name: 'b', ...power(2) },
  ],
}

function open(config: object = SUM, over: Partial<WidgetSettingsProps> = {}, isAdmin = true) {
  const onDone = vi.fn<(change: WidgetChange) => void>()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ConfirmDialogProvider>
        <MemoryRouter>
          <WidgetSettings
            widget={widget('value001', 'computed-value', [], { ...config })}
            name="Computed value"
            ownName="Computed value"
            pages={[]}
            size={{ w: 2, h: 1 }}
            columns={12}
            editing={{ callerId: 'alice', dashboardId: 'dash1', isAdmin, breakpoint: 'desktop' }}
            onDone={onDone}
            onClose={() => undefined}
            {...over}
          />
        </MemoryRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>,
  )
  return onDone
}
const done = (): void => void fireEvent.click(screen.getByRole('button', { name: 'Done' }))
const choose = (name: string, choice: string): void => {
  fireEvent.click(screen.getByRole('combobox', { name }))
  fireEvent.click(screen.getByRole('option', { name: choice }))
}

it('a new one is not added before it has a reading', () => {
  const onDone = open(START_VALUE, { isNew: true })
  expect(screen.getByText('Choose at least one reading')).toBeTruthy()
  done()
  expect(onDone).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('0 picked'))
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual({
    op: 'sum',
    inputs: [{ name: 'a', ...power(1) }],
  })
})

it('shows the result now, and asks again for another calculation', async () => {
  open()
  expect(await screen.findByText('1.84')).toBeTruthy()
  expect(screen.getByText('Sum of 2')).toBeTruthy()
  choose('Calculation', 'Highest')
  await waitFor(() => expect(hub.resolve.mock.lastCall?.[0].items[0].config.op).toBe('max'))
})

it('a colour is typed in the unit on the screen, and kept in the base unit', async () => {
  const onDone = open()
  await screen.findByText('1.84')
  fireEvent.click(screen.getByRole('button', { name: 'Add a colour' }))
  const from = screen.getByRole('spinbutton', { name: 'From' })
  expect(from).toHaveProperty('value', '2')
  fireEvent.change(from, { target: { value: '1.5' } })
  done()
  expect(onDone.mock.lastCall?.[0].config['thresholds']).toEqual([{ from: 1500, tone: 'warning' }])
})

it('while nothing answers, a colour cannot be typed in a unit nobody knows', async () => {
  answerWith({ value: null, unit: '', baseUnit: '', used: 0, reason: 'unread' })
  open()
  expect(await screen.findByText('Not available: 2 of 2 readings cannot be read')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Add a colour' })).toBeNull()
})

it('a difference is of two readings', async () => {
  const onDone = open()
  fireEvent.click(screen.getByText('2 picked'))
  choose('Calculation', 'Difference')
  expect(screen.getByText('Choose exactly two readings')).toBeTruthy()
  done()
  expect(onDone).not.toHaveBeenCalled()
})

it('offers the units its readings convert to, and drops the choice with "Automatic"', async () => {
  const onDone = open()
  await screen.findByText('1.84')
  choose('Unit', 'W')
  choose('Decimals', '0')
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual({ ...SUM, unit: 'W', decimals: 0 })
  choose('Unit', 'Automatic')
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual({ ...SUM, decimals: 0 })
})

it('a count asks for a rule, and stores nothing of the readings', async () => {
  const onDone = open()
  choose('Calculation', 'How many')
  choose('What to look for', 'Doors and windows')
  expect(screen.queryByRole('combobox', { name: 'Unit' })).toBeNull()
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual({
    op: 'count',
    rule: { kind: 'contact', test: 'active' },
  })
})

it('a formula says what each letter is, in the unit it comes in', async () => {
  const onDone = open()
  choose('Calculation', 'Formula')
  expect(screen.getByText('Plug 1 · Power')).toBeTruthy()
  expect(screen.getAllByText('W')).toHaveLength(2)
  fireEvent.change(screen.getByRole('textbox', { name: 'Formula' }), {
    target: { value: '(a + b) / 1000' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Unit of the result' }), {
    target: { value: 'kW' },
  })
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual({
    ...SUM,
    op: 'formula',
    expr: '(a + b) / 1000',
    unit: 'kW',
  })
})

it.each(['a +', 'a + c', 'schmitt(a, 2, 1)'])('a formula like "%s" is not kept', (expr) => {
  const onDone = open({ ...SUM, op: 'formula', expr: 'a' })
  fireEvent.change(screen.getByRole('textbox', { name: 'Formula' }), { target: { value: expr } })
  expect(screen.getByText('This formula cannot be worked out')).toBeTruthy()
  done()
  expect(onDone).not.toHaveBeenCalled()
})

it('a reading taken away from a formula that uses it is noticed', () => {
  open({ ...SUM, inputs: SUM.inputs.slice(0, 1), op: 'formula', expr: 'a + b' })
  expect(screen.getByText('This formula cannot be worked out')).toBeTruthy()
})

it('a removed device is said, and taken out only when the person says so', async () => {
  const [a, b] = SUM.inputs
  const onDone = open({ ...SUM, inputs: [{ ...a, deviceId: null }, b] })
  expect(screen.getByText('The device of a reading was removed')).toBeTruthy()
  expect(screen.getByText('1 picked')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Go on without it' }))
  expect(screen.queryByText('The device of a reading was removed')).toBeNull()
  done()
  expect(onDone.mock.lastCall?.[0].config['inputs']).toEqual([b])
})

it('who is no admin cannot change what it is made of, but can change how it is written', async () => {
  const onDone = open(SUM, {}, false)
  expect(await screen.findByText('1.84')).toBeTruthy()
  expect(screen.queryByRole('combobox', { name: 'Calculation' })).toBeNull()
  expect(screen.queryByText('2 picked')).toBeNull()
  choose('Decimals', '1')
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual({ ...SUM, decimals: 1 })
})

it('one of another version stays as it is', () => {
  const later = { op: 'spread', inputs: [] }
  const onDone = open(later)
  expect(screen.getByText('This version cannot read this rule')).toBeTruthy()
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual(later)
})

it('without a number still says that it could not be read again', async () => {
  answerWith({ value: null, reason: 'mixed' })
  open()
  expect(
    await screen.findByText('Not available: the readings do not measure the same thing'),
  ).toBeTruthy()
  expect(screen.queryByText('May be out of date')).toBeNull()
  hub.resolve.mockRejectedValue(new Error('away'))
  fireEvent(window, new Event('visibilitychange'))
  expect(await screen.findByText('May be out of date')).toBeTruthy()
  expect(screen.getByText('Not available: the readings do not measure the same thing')).toBeTruthy()
})
