import {
  type DeviceInfo,
  type LinkedTriggerSource,
  DeviceType,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  readRecipeLiteral,
} from '@dominevo/types'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ConfirmDialogProvider, DeviceFleetProvider } from '@dominevo/ui-library'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import { MemoryRouter } from 'react-router-dom'
import { CustomizeDraftProvider } from '../../customize-draft'

const LIGHT = {
  id: 5767,
  name: 'Luce studio',
  addonId: 'ha',
  stableId: 'light.studio',
  type: DeviceType.Light,
  location: 'Studio',
  role: null,
  disabled: false,
  parentDeviceId: null,
  online: true,
  features: [],
  isCamera: false,
  config: {},
}
const LIVE = {
  blockId: '4864c0cc',
  updatedAt: 111,
  name: 'Pulsante studio → Luce studio',
  enabled: true,
  templateId: 'builtin:linked-trigger',
  values: linkedTriggerActionValues({
    targetDeviceId: 5767,
    action: { actionId: 'switch.toggle' },
    sources: [
      {
        kind: 'device-fired',
        deviceId: 12,
        sourceIds: ['1'],
        eventIds: ['PRESS_SHORT'],
      },
      {
        kind: 'device-fired',
        deviceId: 12,
        sourceIds: ['2'],
        eventIds: ['PRESS_SHORT'],
      },
    ],
  }),
}

/** The thermometer's motion holds the light on for five minutes. */
const MOTION_HOLD = {
  blockId: 'hall',
  updatedAt: 222,
  name: 'Termometro → Luce studio',
  enabled: true,
  templateId: 'builtin:linked-trigger',
  values: linkedTriggerActionValues({
    targetDeviceId: 5767,
    action: { actionId: 'switch.on' },
    onForSeconds: 300,
    sources: [
      {
        kind: 'device-becomes',
        deviceId: 14,
        cap: 'motion',
        fieldPath: 'detected',
        becomes: true,
      },
    ],
  }),
}

interface InstancesAnswer {
  readonly status: string
  readonly data?: { readonly instances: readonly unknown[] }
  readonly error?: { readonly message: string }
}
const instances = vi.hoisted((): { current: InstancesAnswer } => ({
  current: { status: 'success', data: { instances: [] } },
}))
const capsOf = vi.hoisted((): { current: ReadonlyMap<number, readonly string[]> } => ({
  current: new Map(),
}))
/** What the event-emitter slice answers: pending until a spec gives the device a vocabulary. */
const slice = vi.hoisted((): { current: { status: string; data: unknown } } => ({
  current: { status: 'pending', data: undefined },
}))
/** The camera joins the offered devices only in the specs that pick one. */
const withCamera = vi.hoisted((): { current: boolean } => ({ current: false }))
const create = vi.fn(async (_input: { block: { name: string; code: string } }) => ({}))
const SAVED = { block: { updatedAt: 999 } }
const update = vi.fn(
  async (_input: { blockId: string; block: { code: string }; expectedUpdatedAt: number }) => SAVED,
)
const remove = vi.fn(async (_input: { blockId: string; expectedUpdatedAt: number }) => ({}))
const setEnabled = vi.fn(
  async (_input: { blockId: string; enabled: boolean; expectedUpdatedAt: number }) => SAVED,
)

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useDeviceStateGetCapSlice: () => slice.current,
    useZonesListZones: () => ({ status: 'success', data: [] }),
    useDeviceManagerListAreas: () => ({ data: [] }),
    // The rows' activation history asks for traces; none is the answer these specs do not look at.
    useCoreBlocksGetTraces: () => ({
      data: { traces: [], lastError: null },
      error: null,
    }),
    useCoreBlocksListTemplateInstances: () => ({
      ...instances.current,
      refetch: vi.fn(async () => undefined),
    }),
    useCoreBlocksCreate: () => ({ mutateAsync: create }),
    useCoreBlocksUpdate: () => ({ mutateAsync: update }),
    useCoreBlocksDelete: () => ({ mutateAsync: remove }),
    useCoreBlocksSetEnabled: () => ({ mutateAsync: setEnabled }),
  }
})
vi.mock('../../../../device-do-action/use-device-bound-caps', () => ({
  useDevicesBoundCaps: () => ({ data: capsOf.current }),
}))
vi.mock('../../assignments/use-cap-index', () => ({
  useCapIndex: () => ({ kind: 'known', value: capsOf.current }),
}))
vi.mock('../../assignments/use-devices-with-caps', () => ({
  useDevicesWithCaps: (capNames: readonly string[]) => ({
    kind: 'known',
    value: new Set(
      [...capsOf.current].flatMap(([id, caps]) =>
        caps.some((cap) => capNames.includes(cap)) ? [id] : [],
      ),
    ),
  }),
}))
vi.mock('../../assignments/use-commandable-devices', () => ({
  useCommandableDevices: () => ({ kind: 'pending' }),
}))
const CAMERA = vi.hoisted(() => ({
  id: 15,
  name: 'Telecamera',
  addonId: 'cam',
  stableId: 'c15',
  type: 'camera',
  location: 'Ingresso',
  isCamera: true,
  integration: 'Reolink',
}))
vi.mock('../../assignments/use-source-candidates', () => ({
  useCandidateDevices: () => ({
    kind: 'known',
    value: [
      ...(withCamera.current ? [CAMERA] : []),
      {
        id: 12,
        name: 'Pulsante studio',
        addonId: 'hm',
        stableId: 'b12',
        parentDeviceId: 99,
        type: 'button',
        location: 'Studio',
        isCamera: false,
        integration: 'Homematic',
      },
      {
        id: 13,
        name: 'Pulsante ingresso',
        addonId: 'hm',
        stableId: 'b13',
        type: 'button',
        location: 'Ingresso',
        isCamera: false,
        integration: 'Homematic',
      },
      {
        id: 14,
        name: 'Termometro',
        addonId: 'hm',
        stableId: 't14',
        type: 'sensor',
        location: 'Studio',
        isCamera: false,
        integration: 'Homematic',
      },
    ],
  }),
}))
/** The condition editor needs a tRPC client of its own (a device picker); the trigger spec does not. */
const NIGHT_AND_SWITCH = {
  kind: 'all',
  children: [
    { kind: 'time-is', preset: 'night' },
    {
      kind: 'device-is',
      deviceId: 5767,
      cap: 'switch',
      fieldPath: 'on',
      operator: 'eq',
      value: true,
    },
  ],
} as const
/** Two events under ALL: the engine refuses it, so the tree can never be true. */
const TWO_EVENTS = {
  kind: 'all',
  children: [
    { kind: 'device-fired', deviceId: 1 },
    { kind: 'device-fired', deviceId: 2 },
  ],
} as const
vi.mock('../../../../../pages/build/automation/automation-data', () => ({
  useAutomationDevices: () => [],
}))
vi.mock('../../../../../pages/build/automation/ConditionEditor', async (importActual) => ({
  ...(await importActual<typeof import('../../../../../pages/build/automation/ConditionEditor')>()),
  ConditionEditor: (p: { value: unknown; onChange: (value: unknown) => void }) => (
    <div>
      <span data-testid="shown-condition">{JSON.stringify(p.value)}</span>
      <button type="button" onClick={() => p.onChange(NIGHT_AND_SWITCH)}>
        set-condition
      </button>
      <button type="button" onClick={() => p.onChange(TWO_EVENTS)}>
        set-broken
      </button>
    </div>
  ),
}))
function dialogRadios(): HTMLInputElement[] {
  return within(screen.getByRole('dialog')).getAllByRole('radio')
}
/** A row's first line: the device's name, without the integration line under it. */
const nameOf = (radio: HTMLInputElement): string =>
  radio.closest('label')?.querySelector('span > span')?.textContent ?? ''
const offeredNames = (): string[] => dialogRadios().map(nameOf)
const checkedNames = (): string[] =>
  dialogRadios()
    .filter((r) => r.checked)
    .map(nameOf)
function pickRadio(name: RegExp): HTMLElement {
  return within(screen.getByRole('dialog')).getByRole('radio', { name })
}
const { TriggerButtons, TriggerItem, TriggerSource, TriggerValue } = await import(
  '../TriggerRowCells'
)
const { useDeviceLinks } = await import('../useDeviceLinks')

/** The rows as the Customize table lays them out: one cell each, plus the "+ Add" entry and the dialog. */
function Harness({ device }: { readonly device: DeviceInfo }): ReactNode {
  const links = useDeviceLinks(device)
  const states = { target: links.triggeredBy, source: links.controls }
  const state = links.triggeredBy
  return (
    <div>
      {state.lines.map((line, i) => (
        <div key={`${line.kind}-${String(i)}`} data-testid="line">
          <TriggerItem line={line} />
          <TriggerValue line={line} />
          <TriggerSource line={line} states={states} />
          <TriggerButtons line={line} states={states} />
        </div>
      ))}
      {state.canAdd && (
        <button type="button" onClick={state.openAdd}>
          Add trigger
        </button>
      )}
      {state.dialog}
    </div>
  )
}

function wrap(node: ReactNode): ReactNode {
  return (
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <ConfirmDialogProvider>
          <CustomizeDraftProvider order={['triggers', 'controls']}>{node}</CustomizeDraftProvider>
        </ConfirmDialogProvider>
      </QueryClientProvider>
    </MemoryRouter>
  )
}

/** The device declares two events (one part): what a new link offers to pick from. */
function declareEvents(): void {
  slice.current = {
    status: 'success',
    data: {
      eventTypes: ['PRESS_SHORT', 'PRESS_LONG'],
      vocabulary: [
        {
          id: 'PRESS_SHORT',
          label: 'Short press',
          source: { id: '1', label: 'Top' },
        },
        {
          id: 'PRESS_LONG',
          label: 'Long press',
          source: { id: '1', label: 'Top' },
        },
      ],
      lastEvent: null,
      eventCountSinceStart: 0,
    },
  }
}

/** The section's own Save: nothing is written until it is pressed. */
function pressSave(): void {
  fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
}

/** The trigger dialog's Save: it only moves the change into the section's draft. */
async function saveDialog(): Promise<void> {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Save$/i }))
  // The dialog closes by stepping back over its history entry, which lands a tick later.
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}

function paramsIn(code: string) {
  const read = readRecipeLiteral(code)
  const link = read.status === 'recipe' ? read.recipe.template : undefined
  return link === undefined ? null : linkedTriggerActionParamsOf(link.values)
}

beforeEach(() => {
  // Dialog state lives in the URL (history-owned modals); start every test on a clean one.
  window.history.replaceState(null, '', '/')
  instances.current = { status: 'success', data: { instances: [LIVE] } }
  // Every device carries `switch` and `event-emitter` here except the thermometer.
  capsOf.current = new Map([
    [5767, ['switch']],
    [12, ['event-emitter']],
    [13, ['event-emitter']],
  ])
  slice.current = { status: 'pending', data: undefined }
  withCamera.current = false
  for (const fn of [create, update, remove, setEnabled]) fn.mockClear()
})

/** Pick in the "Turn off" row of the open dialog. */
function turnOff(name: string): void {
  fireEvent.click(screen.getByTestId('trigger-turn-off'))
  fireEvent.click(screen.getByRole('option', { name }))
}

describe('Triggered by rows', () => {
  it('shows the stored trigger as one row: source, event and parts, action', () => {
    render(wrap(<Harness device={LIGHT} />))
    expect(screen.getByText('Pulsante studio')).toBeTruthy()
    expect(screen.getByText(/PRESS_SHORT/)).toBeTruthy()
    expect(screen.getByText(/1, 2/)).toBeTruthy()
  })

  it('is absent on a device nothing can command and that has no trigger', () => {
    instances.current = { status: 'success', data: { instances: [] } }
    capsOf.current = new Map()
    const { container } = render(wrap(<Harness device={LIGHT} />))
    expect(container.textContent).toBe('')
  })

  it('does not claim "none" while the triggers have not answered', () => {
    instances.current = { status: 'pending' }
    render(wrap(<Harness device={LIGHT} />))
    expect(screen.queryByText(/None/i)).toBeNull()
    expect(screen.getByRole('status')).toBeTruthy()
  })

  it('offers only event-emitting devices that are not already a source, and creates one automation per pick', async () => {
    declareEvents()
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(screen.getByRole('button', { name: /Add trigger/i }))
    expect(offeredNames()).toEqual(['Pulsante ingresso'])
    fireEvent.click(pickRadio(/Pulsante ingresso/))
    fireEvent.click(screen.getByRole('button', { name: 'Short press' }))
    await saveDialog()
    expect(screen.getByText('Pulsante ingresso')).toBeTruthy()
    expect(create).not.toHaveBeenCalled()
    pressSave()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    const block = create.mock.calls[0]?.[0].block
    expect(paramsIn(block?.code ?? '')).toEqual({
      targetDeviceId: 5767,
      action: { actionId: 'switch.toggle' },
      sources: [{ kind: 'device-fired', deviceId: 13, eventIds: ['PRESS_SHORT'] }],
    })
  })

  it('removing the only source deletes the automation only when saved', async () => {
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(screen.getByRole('button', { name: /Remove Pulsante studio/i }))
    // The remove asks first, naming the source; nothing is dropped until it is confirmed.
    const ask = await screen.findByRole('dialog')
    expect(ask.textContent).toContain('Pulsante studio')
    fireEvent.click(within(ask).getByRole('button', { name: /remove/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(remove).not.toHaveBeenCalled()
    await screen.findByRole('button', { name: /^Save$/i })
    pressSave()
    await waitFor(() =>
      expect(remove).toHaveBeenCalledWith({
        blockId: '4864c0cc',
        expectedUpdatedAt: 111,
      }),
    )
    expect(update).not.toHaveBeenCalled()
  })

  const editRow = (who: RegExp = /Pulsante studio/i): void => {
    fireEvent.click(
      screen.getByRole('button', {
        name: new RegExp(`Edit the trigger from .*${who.source}`, 'i'),
      }),
    )
  }

  /** Picks an action in the dialog's own Action section. */
  const pickAction = async (name: RegExp): Promise<void> => {
    const section = within(screen.getByTestId('trigger-action'))
    fireEvent.click(section.getByTestId('trigger-action-select'))
    fireEvent.click(await screen.findByRole('option', { name }))
  }

  it('the table row is a summary: the action as text, no picker in the row', () => {
    render(wrap(<Harness device={LIGHT} />))
    expect(screen.getByText('Toggle')).toBeTruthy()
    expect(screen.queryByTestId('trigger-action-4864c0cc:12')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('the dialog has a Source and an Action section, and the target is always this device', async () => {
    render(wrap(<Harness device={LIGHT} />))
    editRow()
    expect(screen.getByTestId('trigger-source')).toBeTruthy()
    expect(screen.getByTestId('trigger-action')).toBeTruthy()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    // the one device picker is the source's: there is no target selector
    expect(screen.getAllByTestId('customize-device-picker')).toHaveLength(1)
  })

  it('changing the action in the dialog writes only the code, so the fields it does not own stay on the block', async () => {
    render(wrap(<Harness device={LIGHT} />))
    editRow()
    await pickAction(/turn off/i)
    await saveDialog()
    expect(update).not.toHaveBeenCalled()
    pressSave()
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    const sent: unknown = update.mock.calls[0]?.[0]
    expect(sent).toMatchObject({ blockId: '4864c0cc' })
    const block: unknown = Reflect.get(Object(sent), 'block')
    expect(Object.keys(Object(block))).toEqual(['code'])
    expect(String(Reflect.get(Object(block), 'code'))).toContain('switch.off')
  })

  it('the action picker offers what the commanded device offers, and only that', async () => {
    render(wrap(<Harness device={LIGHT} />))
    editRow()
    fireEvent.click(
      within(screen.getByTestId('trigger-action')).getByTestId('trigger-action-select'),
    )
    const names = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(names).toEqual(expect.arrayContaining(['Turn on', 'Turn off', 'Toggle']))
    expect(names).not.toContain('Press')
  })

  it('a device that is no switch is sent its own action: a button is pressed', async () => {
    capsOf.current = new Map([
      [5767, ['button']],
      [13, ['event-emitter']],
    ])
    declareEvents()
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(screen.getByRole('button', { name: /Add trigger/i }))
    fireEvent.click(pickRadio(/Pulsante ingresso/))
    fireEvent.click(screen.getByRole('button', { name: 'Short press' }))
    await saveDialog()
    pressSave()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(paramsIn(create.mock.calls[0]?.[0].block.code ?? '')).toMatchObject({
      action: { actionId: 'button.press' },
    })
  })

  it('a new link is saved only when both sections are complete, and says what is missing', async () => {
    declareEvents()
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(screen.getByRole('button', { name: /Add trigger/i }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByTestId('trigger-missing').textContent).toMatch(/source device/i)
    expect(dialog.getByRole('button', { name: /^Save$/i })).toHaveProperty('disabled', true)
    fireEvent.click(pickRadio(/Pulsante ingresso/))
    await waitFor(() =>
      expect(within(screen.getByRole('dialog')).getByTestId('trigger-missing').textContent).toMatch(
        /an event/i,
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Short press' }))
    await waitFor(() => expect(screen.queryByTestId('trigger-missing')).toBeNull())
    expect(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: /^Save$/i,
      }),
    ).toHaveProperty('disabled', false)
  })

  it('turning a device off after five minutes is offered with a turn-on action only, written with the same partial update', async () => {
    render(wrap(<Harness device={LIGHT} />))
    editRow()
    // a toggle has no way back: no row
    expect(screen.queryByTestId('trigger-turn-off')).toBeNull()
    await pickAction(/turn on/i)
    turnOff('After a time')
    await saveDialog()
    pressSave()
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    const block = update.mock.calls[0]?.[0].block
    expect(Object.keys(Object(block))).toEqual(['code'])
    expect(paramsIn(block?.code ?? '')).toMatchObject({
      action: { actionId: 'switch.on' },
      onForSeconds: 300,
    })
  })

  it('a motion trigger shows its time one field per unit in the dialog, and writes it only when saved', async () => {
    instances.current = {
      status: 'success',
      data: { instances: [MOTION_HOLD] },
    }
    render(wrap(<Harness device={LIGHT} />))
    expect(screen.getByText('Motion detected')).toBeTruthy()
    expect(screen.getByText(/off again after 5m/)).toBeTruthy()
    editRow(/Termometro/i)
    const minutes = screen.getByTestId('trigger-turn-off-for-minutes')
    expect(minutes).toHaveProperty('value', '5')
    fireEvent.change(minutes, { target: { value: '10' } })
    fireEvent.blur(minutes)
    await saveDialog()
    expect(update).not.toHaveBeenCalled()
    pressSave()
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(paramsIn(update.mock.calls[0]?.[0].block.code ?? '')).toMatchObject({
      action: { actionId: 'switch.on' },
      onForSeconds: 600,
    })
  })

  it('a time outside one second to one day is not kept', async () => {
    instances.current = {
      status: 'success',
      data: { instances: [MOTION_HOLD] },
    }
    render(wrap(<Harness device={LIGHT} />))
    editRow(/Termometro/i)
    const minutes = screen.getByTestId('trigger-turn-off-for-minutes')
    fireEvent.change(minutes, { target: { value: '0' } })
    fireEvent.blur(minutes)
    await saveDialog()
    expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it("a time above the device's run limit is never kept, so Save cannot write it", async () => {
    instances.current = {
      status: 'success',
      data: { instances: [MOTION_HOLD] },
    }
    // A siren may be held on for ten minutes at most.
    render(wrap(<Harness device={{ ...LIGHT, role: 'siren' }} />))
    editRow(/Termometro/i)
    const minutes = screen.getByTestId('trigger-turn-off-for-minutes')
    fireEvent.change(minutes, { target: { value: '30' } })
    fireEvent.blur(minutes)
    await saveDialog()
    expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('a picked motion sensor becomes "on, off five minutes after the motion ends"', async () => {
    capsOf.current = new Map([
      [5767, ['switch']],
      [13, ['motion']],
    ])
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(screen.getByRole('button', { name: /Add trigger/i }))
    fireEvent.click(pickRadio(/Pulsante ingresso/))
    await saveDialog()
    pressSave()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(paramsIn(create.mock.calls[0]?.[0].block.code ?? '')).toEqual({
      targetDeviceId: 5767,
      action: { actionId: 'switch.on' },
      onForSeconds: 300,
      onForSourceEnds: true,
      sources: [
        {
          kind: 'device-becomes',
          deviceId: 13,
          cap: 'motion',
          fieldPath: 'detected',
          becomes: true,
        },
      ],
    })
  })

  it('Discard drops every pending edit without a write, and the stored row is back', async () => {
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(screen.getByRole('button', { name: /Remove Pulsante studio/i }))
    const ask = await screen.findByRole('dialog')
    fireEvent.click(within(ask).getByRole('button', { name: /remove/i }))
    await waitFor(() => expect(screen.queryByText('Pulsante studio')).toBeNull())
    expect(screen.queryByText('Pulsante studio')).toBeNull()
    // The bar follows the section's pending count a render later than the row leaves.
    fireEvent.click(await screen.findByRole('button', { name: /^Discard$/i }))
    expect(screen.getByText('Pulsante studio')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
    for (const fn of [create, update, remove, setEnabled]) expect(fn).not.toHaveBeenCalled()
  })

  it('the active switch is a pending change too, written as one setEnabled on Save', async () => {
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(screen.getByRole('switch', { name: /Active/i }))
    expect(setEnabled).not.toHaveBeenCalled()
    pressSave()
    await waitFor(() =>
      expect(setEnabled).toHaveBeenCalledWith({
        blockId: '4864c0cc',
        enabled: false,
        expectedUpdatedAt: 111,
      }),
    )
  })

  it('names a trigger it cannot read and never rewrites it', () => {
    instances.current = {
      status: 'success',
      data: {
        instances: [{ ...LIVE, blockId: 'zz', name: 'Strano', values: { target: 5767 } }],
      },
    }
    render(wrap(<Harness device={LIGHT} />))
    expect(screen.getByRole('alert').textContent).toContain('Strano')
  })

  it('names a source like every other device list: the parent first, then the device', () => {
    const fleet = [
      {
        id: 99,
        name: 'Telecomando',
        type: 'container',
        stableId: 'c99',
        parentDeviceId: null,
      },
      {
        id: 12,
        name: 'Pulsante studio',
        type: 'button',
        stableId: 'b12',
        parentDeviceId: 99,
      },
    ]
    render(
      wrap(
        <DeviceFleetProvider devices={fleet}>
          <Harness device={LIGHT} />
        </DeviceFleetProvider>,
      ),
    )
    expect(screen.queryByText('Pulsante studio')).toBeNull()
    expect(screen.getAllByText(/Telecomando/).length).toBeGreaterThan(0)
  })

  it('an edit that changes only the source device keeps every condition and writes only the code', async () => {
    const perPart = {
      ...LIVE,
      values: linkedTriggerActionValues({
        targetDeviceId: 5767,
        action: { actionId: 'switch.toggle' },
        sources: [
          {
            kind: 'device-fired',
            deviceId: 12,
            sourceIds: ['1'],
            eventIds: ['PRESS_SHORT'],
          },
          {
            kind: 'device-fired',
            deviceId: 12,
            sourceIds: ['2'],
            eventIds: ['PRESS_LONG'],
          },
        ],
      }),
    }
    instances.current = { status: 'success', data: { instances: [perPart] } }
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(
      screen.getByRole('button', {
        name: /Edit the trigger from .*Pulsante studio/i,
      }),
    )
    fireEvent.click(pickRadio(/Pulsante ingresso/))
    await saveDialog()
    expect(update).not.toHaveBeenCalled()
    pressSave()
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    const block = update.mock.calls[0]?.[0].block
    expect(update.mock.calls[0]?.[0].blockId).toBe('4864c0cc')
    expect(Object.keys(Object(block))).toEqual(['code'])
    expect(paramsIn(block?.code ?? '')?.sources).toEqual([
      {
        kind: 'device-fired',
        deviceId: 13,
        sourceIds: ['1'],
        eventIds: ['PRESS_SHORT'],
      },
      {
        kind: 'device-fired',
        deviceId: 13,
        sourceIds: ['2'],
        eventIds: ['PRESS_LONG'],
      },
    ])
  })

  it('an edit saved without touching anything is not a change', async () => {
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(
      screen.getByRole('button', {
        name: /Edit the trigger from .*Pulsante studio/i,
      }),
    )
    await saveDialog()
    expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('Add and Edit open the same single dialog, with the one-device picker inside', async () => {
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(screen.getByRole('button', { name: /Add trigger/i }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByTestId('customize-device-picker')).toBeTruthy()
    expect(checkedNames()).toEqual([])
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: /^Cancel$/i,
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(
      screen.getByRole('button', {
        name: /Edit the trigger from .*Pulsante studio/i,
      }),
    )
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByTestId('customize-device-picker')).toBeTruthy()
    // The source being edited is offered and chosen, beside the devices that are not yet a source.
    expect(checkedNames()).toEqual(['Pulsante studio'])
    expect(offeredNames()).toEqual(['Pulsante ingresso', 'Pulsante studio'])
  })

  it('a device-event trigger opens the edit dialog too', () => {
    instances.current = {
      status: 'success',
      data: {
        instances: [
          {
            ...LIVE,
            values: linkedTriggerActionValues({
              targetDeviceId: 5767,
              action: { actionId: 'switch.toggle' },
              sources: [{ kind: 'device-event', deviceId: 12, category: 'doorbell' }],
            }),
          },
        ],
      },
    }
    render(wrap(<Harness device={LIGHT} />))
    fireEvent.click(
      screen.getByRole('button', {
        name: /Edit the trigger from .*Pulsante studio/i,
      }),
    )
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  describe('the one dialog writes what it shows', () => {
    const FLEET = [
      {
        id: 5767,
        name: 'Luce studio',
        type: 'light',
        stableId: 'l',
        parentDeviceId: null,
      },
      {
        id: 12,
        name: 'Pulsante studio',
        type: 'button',
        stableId: 'b12',
        parentDeviceId: null,
      },
      {
        id: 13,
        name: 'Pulsante ingresso',
        type: 'button',
        stableId: 'b13',
        parentDeviceId: null,
      },
      {
        id: 15,
        name: 'Telecamera',
        type: 'camera',
        stableId: 'c15',
        parentDeviceId: null,
      },
    ]
    const renderTable = (): void => {
      render(
        wrap(
          <DeviceFleetProvider devices={FLEET}>
            <Harness device={LIGHT} />
          </DeviceFleetProvider>,
        ),
      )
    }
    const openEdit = (): void => {
      fireEvent.click(
        screen.getByRole('button', {
          name: /Edit the trigger from .*Pulsante studio/i,
        }),
      )
    }
    const openAdd = (): void => {
      fireEvent.click(screen.getByRole('button', { name: /Add trigger/i }))
    }
    const writtenParams = async () => {
      pressSave()
      await waitFor(() => expect(create.mock.calls.length + update.mock.calls.length).toBe(1))
      const code = create.mock.calls[0]?.[0].block.code ?? update.mock.calls[0]?.[0].block.code
      return paramsIn(code ?? '')
    }

    it('a new emitter trigger writes the events and parts chosen in the dialog', async () => {
      slice.current = {
        status: 'success',
        data: {
          eventTypes: ['PRESS_SHORT', 'PRESS_LONG'],
          vocabulary: [
            {
              id: 'PRESS_SHORT',
              label: 'Short press',
              source: { id: '1', label: 'Top' },
            },
            {
              id: 'PRESS_LONG',
              label: 'Long press',
              source: { id: '1', label: 'Top' },
            },
            {
              id: 'PRESS_SHORT',
              label: 'Short press',
              source: { id: '2', label: 'Bottom' },
            },
            {
              id: 'PRESS_LONG',
              label: 'Long press',
              source: { id: '2', label: 'Bottom' },
            },
          ],
          lastEvent: null,
          eventCountSinceStart: 0,
        },
      }
      instances.current = { status: 'success', data: { instances: [] } }
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Pulsante ingresso/))
      const events = screen.getByRole('group', { name: 'Events' })
      fireEvent.click(within(events).getByRole('button', { name: 'Short press' }))
      const parts = screen.getByRole('group', { name: 'Parts of the device' })
      fireEvent.click(within(parts).getByRole('button', { name: 'Bottom' }))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.sources).toEqual([
        {
          kind: 'device-fired',
          deviceId: 13,
          sourceIds: ['1'],
          eventIds: ['PRESS_SHORT'],
        },
      ])
    })

    it('a new camera trigger writes the classes chosen in the dialog', async () => {
      instances.current = { status: 'success', data: { instances: [] } }
      withCamera.current = true
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Telecamera/))
      const classes = screen.getByRole('group', { name: 'Detected classes' })
      fireEvent.click(within(classes).getByRole('button', { name: 'Vehicle' }))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.sources).toMatchObject([
        {
          kind: 'detection',
          deviceIds: [15],
          subjects: [{ macro: 'person' }, { macro: 'vehicle' }],
        },
      ])
    })

    it('a new link starts with no event picked and no "All" chip, and cannot be saved empty', () => {
      declareEvents()
      instances.current = { status: 'success', data: { instances: [] } }
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Pulsante ingresso/))
      const events = screen.getByRole('group', { name: 'Events' })
      const chips = within(events).getAllByRole('button')
      expect(chips.map((c) => c.textContent)).toEqual(['Short press', 'Long press'])
      expect(chips.every((c) => c.getAttribute('aria-pressed') === 'false')).toBe(true)
      const save = within(screen.getByRole('dialog')).getByRole('button', {
        name: /^Save$/i,
      })
      expect((save as HTMLButtonElement).disabled).toBe(true)
      expect(screen.getByRole('alert').textContent).toContain('Pick at least one event')
      fireEvent.click(chips[1] as HTMLElement)
      expect((save as HTMLButtonElement).disabled).toBe(false)
      expect(screen.queryByText(/Pick at least one event/)).toBeNull()
      // Unpicking the last event blocks it again; nothing is written from the dialog.
      fireEvent.click(chips[1] as HTMLElement)
      expect((save as HTMLButtonElement).disabled).toBe(true)
      expect(create).not.toHaveBeenCalled()
    })

    it('an existing link offers no "All" chip, for its events or its parts', () => {
      declareEvents()
      renderTable()
      openEdit()
      const events = screen.getByRole('group', { name: 'Events' })
      const parts = screen.getByRole('group', { name: 'Parts of the device' })
      expect(
        within(events)
          .getAllByRole('button')
          .map((c) => c.textContent),
      ).toEqual(['Short press', 'Long press'])
      expect(
        within(parts)
          .getAllByRole('button')
          .map((c) => c.textContent),
      ).toEqual(['Top', '2'])
      expect(screen.queryByText(/Any event|Any part/)).toBeNull()
    })

    it('an existing link with its last event switched off cannot be saved', () => {
      declareEvents()
      renderTable()
      openEdit()
      const events = screen.getByRole('group', { name: 'Events' })
      const save = within(screen.getByRole('dialog')).getByRole('button', {
        name: /^Save$/i,
      })
      expect((save as HTMLButtonElement).disabled).toBe(false)
      fireEvent.click(within(events).getByRole('button', { name: 'Short press' }))
      expect(
        within(events)
          .getAllByRole('button')
          .every((c) => c.getAttribute('aria-pressed') === 'false'),
      ).toBe(true)
      expect((save as HTMLButtonElement).disabled).toBe(true)
      expect(screen.getByRole('alert').textContent).toContain('Pick at least one event')
      fireEvent.click(within(events).getByRole('button', { name: 'Long press' }))
      expect((save as HTMLButtonElement).disabled).toBe(false)
    })

    describe('a link stored without an event list', () => {
      const UNFILTERED = {
        ...LIVE,
        values: linkedTriggerActionValues({
          targetDeviceId: 5767,
          action: { actionId: 'switch.toggle' },
          sources: [{ kind: 'device-fired', deviceId: 12 }],
        }),
      }

      it('shows every declared event on, and its row names them', () => {
        declareEvents()
        instances.current = {
          status: 'success',
          data: { instances: [UNFILTERED] },
        }
        renderTable()
        // The row names the events by the labels the dialog chips show.
        expect(screen.getByText('Short press, Long press')).toBeTruthy()
        expect(screen.queryByText(/Any event/)).toBeNull()
        openEdit()
        const events = screen.getByRole('group', { name: 'Events' })
        const chips = within(events).getAllByRole('button')
        expect(chips.map((c) => c.textContent)).toEqual(['Short press', 'Long press'])
        expect(chips.every((c) => c.getAttribute('aria-pressed') === 'true')).toBe(true)
      })

      it('its row spells out the first two events and counts the rest', () => {
        const ids = ['A', 'B', 'C', 'D', 'E']
        slice.current = {
          status: 'success',
          data: {
            eventTypes: ids,
            vocabulary: ids.map((id) => ({ id, label: `Event ${id}` })),
            lastEvent: null,
            eventCountSinceStart: 0,
          },
        }
        instances.current = {
          status: 'success',
          data: { instances: [UNFILTERED] },
        }
        renderTable()
        expect(screen.getByText('Event A, Event B +3 more').getAttribute('title')).toBe(
          'Event A, Event B, Event C, Event D, Event E',
        )
      })

      const unfilteredTable = (): void => {
        instances.current = {
          status: 'success',
          data: { instances: [UNFILTERED] },
        }
        renderTable()
      }

      it('saved untouched is not a change: the stored link keeps no event list', async () => {
        declareEvents()
        unfilteredTable()
        openEdit()
        await saveDialog()
        expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
        expect(update).not.toHaveBeenCalled()
      })

      it('a change of its condition alone writes no event list', async () => {
        declareEvents()
        unfilteredTable()
        openEdit()
        fireEvent.click(screen.getByRole('button', { name: 'set-condition' }))
        await saveDialog()
        const params = await writtenParams()
        expect(params?.condition).toEqual(NIGHT_AND_SWITCH)
        expect(params?.sources).toEqual([{ kind: 'device-fired', deviceId: 12 }])
      })

      it('a change of its parts alone writes the parts and no event list', async () => {
        slice.current = {
          status: 'success',
          data: {
            eventTypes: ['PRESS_SHORT'],
            vocabulary: [
              { id: 'PRESS_SHORT', label: 'Short press', source: { id: '1', label: 'Top' } },
              { id: 'PRESS_SHORT', label: 'Short press', source: { id: '2', label: 'Bottom' } },
            ],
            lastEvent: null,
            eventCountSinceStart: 0,
          },
        }
        unfilteredTable()
        openEdit()
        const parts = screen.getByRole('group', { name: 'Parts of the device' })
        fireEvent.click(within(parts).getByRole('button', { name: 'Bottom' }))
        // The event chips still show every event on: the part change did not pick events.
        expect(
          within(screen.getByRole('group', { name: 'Events' }))
            .getAllByRole('button')
            .every((c) => c.getAttribute('aria-pressed') === 'true'),
        ).toBe(true)
        await saveDialog()
        const params = await writtenParams()
        expect(params?.sources).toEqual([{ kind: 'device-fired', deviceId: 12, sourceIds: ['1'] }])
      })

      it('an event switched off and on again is every event: still no list', async () => {
        declareEvents()
        unfilteredTable()
        openEdit()
        fireEvent.click(screen.getByRole('button', { name: 'Long press' }))
        fireEvent.click(screen.getByRole('button', { name: 'Long press' }))
        await saveDialog()
        expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
        expect(update).not.toHaveBeenCalled()
      })

      it('its row says it is checking until the device answers, never nothing', () => {
        unfilteredTable()
        expect(screen.getByText('Checking…').getAttribute('role')).toBe('status')
        expect(screen.queryByText('All events')).toBeNull()
      })

      it('its row says the events could not be read when the read failed', () => {
        slice.current = { status: 'error', data: undefined }
        unfilteredTable()
        expect(
          screen.getByText('What this device can fire could not be read.').getAttribute('role'),
        ).toBe('alert')
        expect(screen.queryByText('All events')).toBeNull()
      })

      it('its row says "All events" for a device that declares no vocabulary', () => {
        slice.current = {
          status: 'success',
          data: {
            eventTypes: [],
            vocabulary: [],
            lastEvent: null,
            eventCountSinceStart: 0,
          },
        }
        unfilteredTable()
        const text = screen.getByText('All events')
        // Plain text of the row, not a chip.
        expect(text.closest('button')).toBeNull()
        expect(text.getAttribute('aria-pressed')).toBeNull()
      })

      it('its row says "All events" for a device that answers it has no event slice', () => {
        slice.current = { status: 'success', data: null }
        unfilteredTable()
        expect(screen.getByText('All events')).toBeTruthy()
        expect(screen.queryByRole('alert')).toBeNull()
      })

      it('switching one event off leaves the others, never an empty list', async () => {
        declareEvents()
        instances.current = {
          status: 'success',
          data: { instances: [UNFILTERED] },
        }
        renderTable()
        openEdit()
        fireEvent.click(screen.getByRole('button', { name: 'Long press' }))
        await saveDialog()
        const params = await writtenParams()
        expect(params?.sources).toEqual([
          { kind: 'device-fired', deviceId: 12, eventIds: ['PRESS_SHORT'] },
        ])
      })

      it('stays as stored while the device has not said which events it declares', async () => {
        instances.current = {
          status: 'success',
          data: { instances: [UNFILTERED] },
        }
        renderTable()
        openEdit()
        await saveDialog()
        expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
        expect(update).not.toHaveBeenCalled()
      })
    })

    it('a stored list with its last missing event switched on is every event: the list is dropped', async () => {
      declareEvents()
      renderTable()
      openEdit()
      fireEvent.click(screen.getByRole('button', { name: 'Long press' }))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.sources).toEqual([
        { kind: 'device-fired', deviceId: 12, sourceIds: ['1', '2'] },
      ])
    })

    it('a stored event list is named in the row by the labels the device declares', () => {
      declareEvents()
      renderTable()
      expect(screen.getByText(/^Short press · /)).toBeTruthy()
      expect(screen.queryByText(/PRESS_SHORT/)).toBeNull()
    })

    it('a new link to a device that answers it has no event slice is saved with no list', async () => {
      slice.current = { status: 'success', data: null }
      instances.current = { status: 'success', data: { instances: [] } }
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Pulsante ingresso/))
      const dialog = within(screen.getByRole('dialog'))
      expect(dialog.queryByRole('alert')).toBeNull()
      expect(dialog.queryByTestId('trigger-missing')).toBeNull()
      await saveDialog()
      const params = await writtenParams()
      expect(params?.sources).toEqual([{ kind: 'device-fired', deviceId: 13 }])
    })

    it('a pick longer than a link stores says so and keeps Save off; every event on is no list', () => {
      const ids = Array.from({ length: 66 }, (_, i) => `E${i}`)
      slice.current = {
        status: 'success',
        data: {
          eventTypes: ids,
          vocabulary: ids.map((id) => ({ id, label: `Event ${id}` })),
          lastEvent: null,
          eventCountSinceStart: 0,
        },
      }
      instances.current = {
        status: 'success',
        data: {
          instances: [
            {
              ...LIVE,
              values: linkedTriggerActionValues({
                targetDeviceId: 5767,
                action: { actionId: 'switch.toggle' },
                sources: [{ kind: 'device-fired', deviceId: 12 }],
              }),
            },
          ],
        },
      }
      renderTable()
      openEdit()
      const dialog = within(screen.getByRole('dialog'))
      const save = dialog.getByRole('button', { name: /^Save$/i })
      fireEvent.click(dialog.getByRole('button', { name: 'Event E0' }))
      expect(dialog.getByRole('alert').textContent).toContain('at most 64')
      expect(save).toHaveProperty('disabled', true)
      fireEvent.click(dialog.getByRole('button', { name: 'Event E0' }))
      expect(dialog.queryByRole('alert')).toBeNull()
      expect(save).toHaveProperty('disabled', false)
    })

    it('the last part cannot be switched off, and every part on writes no part list', async () => {
      declareEvents()
      renderTable()
      openEdit()
      const parts = screen.getByRole('group', { name: 'Parts of the device' })
      fireEvent.click(within(parts).getByRole('button', { name: 'Top' }))
      fireEvent.click(within(parts).getByRole('button', { name: '2' }))
      expect(within(parts).getByRole('button', { name: '2' }).getAttribute('aria-pressed')).toBe(
        'true',
      )
      fireEvent.click(within(parts).getByRole('button', { name: 'Top' }))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.sources).toEqual([
        { kind: 'device-fired', deviceId: 12, eventIds: ['PRESS_SHORT'] },
      ])
    })

    it('the time window and the device-state limit are written with the trigger', async () => {
      declareEvents()
      instances.current = { status: 'success', data: { instances: [] } }
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Pulsante ingresso/))
      fireEvent.click(screen.getByRole('button', { name: 'Short press' }))
      fireEvent.click(screen.getByRole('button', { name: 'set-condition' }))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.condition).toEqual(NIGHT_AND_SWITCH)
    })

    it('a condition that can never hold disables Save until it is fixed', async () => {
      declareEvents()
      instances.current = { status: 'success', data: { instances: [] } }
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Pulsante ingresso/))
      fireEvent.click(screen.getByRole('button', { name: 'Short press' }))
      const save = within(screen.getByRole('dialog')).getByRole('button', {
        name: /^Save$/i,
      })
      fireEvent.click(screen.getByRole('button', { name: 'set-broken' }))
      expect((save as HTMLButtonElement).disabled).toBe(true)
      fireEvent.click(screen.getByRole('button', { name: 'set-condition' }))
      expect((save as HTMLButtonElement).disabled).toBe(false)
    })

    it('an empty tree writes no condition', async () => {
      declareEvents()
      instances.current = { status: 'success', data: { instances: [] } }
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Pulsante ingresso/))
      fireEvent.click(screen.getByRole('button', { name: 'Short press' }))
      expect(screen.getByTestId('shown-condition').textContent).toBe('{"kind":"all","children":[]}')
      await saveDialog()
      const params = await writtenParams()
      expect(params !== null && params !== undefined && 'condition' in params).toBe(false)
    })

    it('an edit keeps the stored conditions of the source it does not change and adds a limit', async () => {
      renderTable()
      openEdit()
      fireEvent.click(screen.getByRole('button', { name: 'set-condition' }))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.condition).toEqual(NIGHT_AND_SWITCH)
      expect(params?.sources).toEqual(
        paramsIn(String(update.mock.calls[0]?.[0].block.code))?.sources,
      )
      expect(
        (params?.sources ?? []).map((source) =>
          source.kind === 'device-fired' ? source.eventIds : null,
        ),
      ).toEqual([['PRESS_SHORT'], ['PRESS_SHORT']])
    })

    it('moving the source to another kind drops the old conditions', async () => {
      withCamera.current = true
      renderTable()
      openEdit()
      fireEvent.click(pickRadio(/Telecamera/))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.sources).toMatchObject([
        { kind: 'detection', deviceIds: [15], subjects: [{ macro: 'person' }] },
      ])
      expect(JSON.stringify(params?.sources)).not.toContain('PRESS_SHORT')
    })

    const oneSource = (source: LinkedTriggerSource, action: { actionId: string }) => ({
      blockId: 'src1',
      updatedAt: 5,
      name: 'Termometro → Luce studio',
      enabled: true,
      templateId: 'builtin:linked-trigger',
      values: linkedTriggerActionValues({
        targetDeviceId: 5767,
        action,
        sources: [source],
      }),
    })

    it('a device with several kinds of source picks one: event, state or detection', async () => {
      instances.current = { status: 'success', data: { instances: [] } }
      withCamera.current = true
      capsOf.current = new Map([
        [5767, ['switch']],
        [15, ['event-emitter']],
      ])
      declareEvents()
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Telecamera/))
      const kinds = screen.getByRole('radiogroup', { name: 'Kind of trigger' })
      expect(
        within(kinds)
          .getAllByRole('radio')
          .map((r) => r.textContent),
      ).toEqual(['Event', 'Detection'])
      expect(screen.getByRole('group', { name: 'Events' })).toBeTruthy()
      fireEvent.click(within(kinds).getByRole('radio', { name: 'Detection' }))
      expect(screen.queryByRole('group', { name: 'Events' })).toBeNull()
      expect(screen.getByRole('group', { name: 'Detected classes' })).toBeTruthy()
      await saveDialog()
      const params = await writtenParams()
      expect(params?.sources).toMatchObject([{ kind: 'detection', deviceIds: [15] }])
    })

    it('a device with one kind of source shows no kind control', () => {
      instances.current = { status: 'success', data: { instances: [] } }
      declareEvents()
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Pulsante ingresso/))
      expect(screen.queryByRole('radiogroup', { name: 'Kind of trigger' })).toBeNull()
    })

    it('a state source with another value reopens as State and keeps its value', async () => {
      const contact: LinkedTriggerSource = {
        kind: 'device-becomes',
        deviceId: 14,
        cap: 'contact',
        fieldPath: 'open',
        becomes: true,
      }
      instances.current = {
        status: 'success',
        data: { instances: [oneSource(contact, { actionId: 'switch.on' })] },
      }
      capsOf.current = new Map([
        [5767, ['switch']],
        [14, ['contact']],
      ])
      renderTable()
      fireEvent.click(
        screen.getByRole('button', {
          name: /Edit the trigger from .*Termometro/i,
        }),
      )
      expect(
        within(screen.getByRole('radiogroup', { name: 'Kind of trigger' }))
          .getByRole('radio', { name: 'State' })
          .getAttribute('aria-checked'),
      ).toBe('true')
      await pickAction(/turn off/i)
      await saveDialog()
      const params = await writtenParams()
      expect(params?.sources).toEqual([contact])
      expect(params?.action).toEqual({ actionId: 'switch.off' })
    })

    describe('a camera with motion, events and detection', () => {
      const kindRadio = (name: string): HTMLElement =>
        within(screen.getByRole('radiogroup', { name: 'Kind of trigger' })).getByRole('radio', {
          name,
        })
      beforeEach(() => {
        withCamera.current = true
        capsOf.current = new Map([
          [5767, ['switch']],
          [15, ['event-emitter', 'motion']],
        ])
        declareEvents()
      })

      it('offers Event, Motion and Detection, and a new link starts on Motion', async () => {
        instances.current = { status: 'success', data: { instances: [] } }
        renderTable()
        openAdd()
        fireEvent.click(pickRadio(/Telecamera/))
        expect(
          within(screen.getByRole('radiogroup', { name: 'Kind of trigger' }))
            .getAllByRole('radio')
            .map((r) => r.textContent),
        ).toEqual(['Event', 'Motion', 'Detection'])
        expect(kindRadio('Motion').getAttribute('aria-checked')).toBe('true')
        await saveDialog()
        const params = await writtenParams()
        expect(params?.sources).toEqual([
          {
            kind: 'device-becomes',
            deviceId: 15,
            cap: 'motion',
            fieldPath: 'detected',
            becomes: true,
          },
        ])
      })

      it('a stored motion row reopens as Motion and keeps it', async () => {
        const motion: LinkedTriggerSource = {
          kind: 'device-becomes',
          deviceId: 15,
          cap: 'motion',
          fieldPath: 'detected',
          becomes: true,
        }
        instances.current = {
          status: 'success',
          data: { instances: [oneSource(motion, { actionId: 'switch.on' })] },
        }
        renderTable()
        fireEvent.click(
          screen.getByRole('button', {
            name: /Edit the trigger from .*Telecamera/i,
          }),
        )
        expect(kindRadio('Motion').getAttribute('aria-checked')).toBe('true')
        await pickAction(/turn off/i)
        await saveDialog()
        const params = await writtenParams()
        expect(params?.sources).toEqual([motion])
      })

      it('a stored detection row still reopens as Detection', () => {
        instances.current = {
          status: 'success',
          data: {
            instances: [
              oneSource(
                {
                  kind: 'detection',
                  deviceIds: [15],
                  subjects: [{ macro: 'person' }],
                },
                { actionId: 'switch.on' },
              ),
            ],
          },
        }
        renderTable()
        fireEvent.click(
          screen.getByRole('button', {
            name: /Edit the trigger from .*Telecamera/i,
          }),
        )
        expect(kindRadio('Detection').getAttribute('aria-checked')).toBe('true')
        expect(screen.getByRole('group', { name: 'Detected classes' })).toBeTruthy()
      })
    })

    it('switching a row on its own device from Detection to Event saves the Event source', async () => {
      instances.current = {
        status: 'success',
        data: {
          instances: [
            oneSource(
              {
                kind: 'detection',
                deviceIds: [15],
                subjects: [{ macro: 'person' }],
              },
              { actionId: 'switch.on' },
            ),
          ],
        },
      }
      capsOf.current = new Map([
        [5767, ['switch']],
        [15, ['event-emitter']],
      ])
      withCamera.current = true
      declareEvents()
      renderTable()
      fireEvent.click(
        screen.getByRole('button', {
          name: /Edit the trigger from .*Telecamera/i,
        }),
      )
      fireEvent.click(
        within(screen.getByRole('radiogroup', { name: 'Kind of trigger' })).getByRole('radio', {
          name: 'Event',
        }),
      )
      fireEvent.click(screen.getByRole('button', { name: 'Short press' }))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.sources).toMatchObject([{ kind: 'device-fired', deviceId: 15 }])
    })

    it('switching a state row to Event without picking an event keeps Save off', () => {
      instances.current = {
        status: 'success',
        data: {
          instances: [
            oneSource(
              {
                kind: 'device-becomes',
                deviceId: 14,
                cap: 'contact',
                fieldPath: 'open',
                becomes: true,
              },
              { actionId: 'switch.on' },
            ),
          ],
        },
      }
      capsOf.current = new Map([
        [5767, ['switch']],
        [14, ['contact', 'event-emitter']],
      ])
      declareEvents()
      renderTable()
      fireEvent.click(
        screen.getByRole('button', {
          name: /Edit the trigger from .*Termometro/i,
        }),
      )
      fireEvent.click(
        within(screen.getByRole('radiogroup', { name: 'Kind of trigger' })).getByRole('radio', {
          name: 'Event',
        }),
      )
      const dialog = within(screen.getByRole('dialog'))
      expect(dialog.getByRole('button', { name: /^Save$/i })).toHaveProperty('disabled', true)
      expect(dialog.getByTestId('trigger-missing')).toBeTruthy()
    })

    it('says it is loading while a new link has not heard the events, and keeps Save off', () => {
      instances.current = { status: 'success', data: { instances: [] } }
      renderTable()
      openAdd()
      fireEvent.click(pickRadio(/Pulsante ingresso/))
      const dialog = within(screen.getByRole('dialog'))
      expect(dialog.getByTestId('trigger-missing').textContent).toMatch(/loading the events/i)
      expect(dialog.getByRole('button', { name: /^Save$/i })).toHaveProperty('disabled', true)
    })

    it('an action the device no longer offers is shown as not offered, and Save keeps it', async () => {
      instances.current = {
        status: 'success',
        data: {
          instances: [
            {
              ...LIVE,
              values: linkedTriggerActionValues({
                targetDeviceId: 5767,
                action: { actionId: 'lock.unlock' },
                sources: [{ kind: 'device-fired', deviceId: 12 }],
              }),
            },
          ],
        },
      }
      renderTable()
      openEdit()
      const dialog = within(screen.getByRole('dialog'))
      expect(dialog.getByTestId('trigger-action').textContent).toMatch(
        /lock\.unlock \(not offered\)/,
      )
      expect(dialog.getByRole('button', { name: /^Save$/i })).toHaveProperty('disabled', false)
      fireEvent.click(screen.getByRole('button', { name: 'set-condition' }))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.action).toEqual({ actionId: 'lock.unlock' })
    })

    it('a source whose kind is not answered keeps its conditions, the limits and Save', async () => {
      capsOf.current = new Map([[5767, ['switch']]])
      renderTable()
      openEdit()
      expect(screen.getByTestId('trigger-conditions')).toBeTruthy()
      const save = within(screen.getByRole('dialog')).getByRole('button', {
        name: /^Save$/i,
      })
      expect((save as HTMLButtonElement).disabled).toBe(false)
      fireEvent.click(screen.getByRole('button', { name: 'set-condition' }))
      await saveDialog()
      const params = await writtenParams()
      expect(params?.condition).toEqual(NIGHT_AND_SWITCH)
    })
  })
})
