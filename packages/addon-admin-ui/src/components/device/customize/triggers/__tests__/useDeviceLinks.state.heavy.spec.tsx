/** A link that starts from a two-state reading, through the section and its dialog (planning#1714). */
import {
  type DeviceInfo,
  type LinkedTriggerActionParams,
  type LinkedTriggerSource,
  DeviceType,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  readRecipeLiteral,
} from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type ReactNode, useSyncExternalStore } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import { CustomizeDraftProvider } from '../../customize-draft'

const LAMP = 20
const DOOR = 21
const PLUG = 22

const listed = (id: number, name: string, type: string) => ({
  id,
  name,
  type,
  addonId: 'vendor',
  stableId: `d${id}`,
  location: 'Studio',
  role: null,
  isCamera: false,
  integration: 'Vendor',
})
const FLEET = vi.hoisted((): { current: readonly unknown[] } => ({ current: [] }))
const caps = vi.hoisted((): { current: ReadonlyMap<number, readonly string[]> | undefined } => ({
  current: undefined,
}))
const stored = vi.hoisted((): { current: readonly unknown[] } => ({ current: [] }))
/** The answer of the hub for every link there is; the page's own links are always read here. */
const everyLink = vi.hoisted(
  (): { status: 'success' | 'pending' | 'error'; readonly drawn: Set<() => void> } => ({
    status: 'success',
    drawn: new Set(),
  }),
)
const refetch = vi.fn(async () => undefined)
const create = vi.fn(async (_input: { block: { code: string } }) => ({}))
const update = vi.fn(async (_input: { block: { code: string } }) => ({ block: { updatedAt: 9 } }))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useDeviceStateGetCapSlice: () => ({ status: 'pending', data: undefined }),
    useDeviceManagerListAreas: () => ({ data: [] }),
    useCoreBlocksGetTraces: () => ({ data: { traces: [], lastError: null }, error: null }),
    useCoreBlocksListTemplateInstances: ({ deviceId }: { deviceId?: number }) => {
      const every = useSyncExternalStore(
        (draw) => {
          everyLink.drawn.add(draw)
          return () => everyLink.drawn.delete(draw)
        },
        () => everyLink.status,
      )
      const status = deviceId === undefined ? every : 'success'
      return {
        status,
        error: status === 'error' ? { message: 'refused' } : null,
        data: status === 'success' ? { instances: stored.current } : undefined,
        isFetching: false,
        refetch,
      }
    },
    useCoreBlocksCreate: () => ({ mutateAsync: create }),
    useCoreBlocksUpdate: () => ({ mutateAsync: update }),
    useCoreBlocksDelete: () => ({ mutateAsync: vi.fn() }),
    useCoreBlocksSetEnabled: () => ({ mutateAsync: vi.fn() }),
  }
})
vi.mock('../../../../device-do-action/use-device-bound-caps', () => ({
  useDevicesBoundCaps: () => ({
    status: caps.current === undefined ? 'pending' : 'success',
    data: caps.current,
  }),
}))
vi.mock('../../assignments/use-cap-index', () => ({
  useCapIndex: () => ({ kind: 'known', value: new Map() }),
}))
vi.mock('../../assignments/use-devices-with-caps', () => ({
  useDevicesWithCaps: () => ({ kind: 'known', value: new Set([20, 21, 22]) }),
}))
vi.mock('../../assignments/use-commandable-devices', () => ({
  useCommandableDevices: () => ({ kind: 'known', value: new Set([20, 22]) }),
}))
vi.mock('../../assignments/use-source-candidates', () => ({
  useCandidateDevices: () => ({ kind: 'known', value: FLEET.current }),
}))
vi.mock('../../../../../pages/build/automation/automation-data', () => ({
  useAutomationDevices: () => [],
}))
vi.mock('../../../../../pages/build/automation/ConditionEditor', async (importActual) => ({
  ...(await importActual<typeof import('../../../../../pages/build/automation/ConditionEditor')>()),
  ConditionEditor: () => null,
}))
const { TriggerButtons, TriggerItem, TriggerSource, TriggerValue } = await import(
  '../TriggerRowCells'
)
const { useDeviceLinks } = await import('../useDeviceLinks')

const device = (id: number, name: string): DeviceInfo => ({
  id,
  name,
  addonId: 'vendor',
  stableId: `d${id}`,
  type: DeviceType.Switch,
  location: 'Studio',
  role: null,
  disabled: false,
  parentDeviceId: null,
  online: true,
  features: [],
  isCamera: false,
  config: {},
})

function Harness({ of }: { readonly of: DeviceInfo }): ReactNode {
  const links = useDeviceLinks(of)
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
      <button type="button" onClick={state.openAdd}>
        Add trigger
      </button>
      {state.dialog}
    </div>
  )
}
const show = (of: DeviceInfo): void => {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <ConfirmDialogProvider>
          <CustomizeDraftProvider order={['triggers', 'controls']}>
            <Harness of={of} />
          </CustomizeDraftProvider>
        </ConfirmDialogProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

const becomes = (
  deviceId: number,
  cap: string,
  fieldPath: string,
  value: boolean,
): LinkedTriggerSource => ({ kind: 'device-becomes', deviceId, cap, fieldPath, becomes: value })
const instance = (blockId: string, params: LinkedTriggerActionParams) => ({
  blockId,
  updatedAt: 1,
  name: blockId,
  enabled: true,
  templateId: 'builtin:linked-trigger',
  values: linkedTriggerActionValues(params),
})
const dialog = () => within(screen.getByRole('dialog'))
const save = () => dialog().getByRole('button', { name: /^Save$/i })
const addFrom = (name: RegExp): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Add trigger' }))
  fireEvent.click(dialog().getByRole('radio', { name }))
}
const written = async (from: typeof create | typeof update) => {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
  await waitFor(() => expect(from).toHaveBeenCalledTimes(1))
  const read = readRecipeLiteral(from.mock.calls[0]?.[0].block.code ?? '')
  const link = read.status === 'recipe' ? read.recipe.template : undefined
  return link === undefined ? null : linkedTriggerActionParamsOf(link.values)
}

/** Pick in the "Turn off" row of the open dialog. */
function turnOff(name: string): void {
  fireEvent.click(screen.getByTestId('trigger-turn-off'))
  fireEvent.click(screen.getByRole('option', { name }))
}

describe('a link that starts from a two-state reading', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
    FLEET.current = [
      listed(LAMP, 'Lamp', 'switch'),
      listed(DOOR, 'Front door', 'sensor'),
      listed(PLUG, 'Plug', 'switch'),
    ]
    caps.current = new Map([
      [LAMP, ['switch']],
      [DOOR, ['contact', 'tamper', 'battery']],
      [PLUG, ['switch']],
    ])
    stored.current = []
    everyLink.status = 'success'
    create.mockClear()
    update.mockClear()
  })

  it('offers a door contact, asks which reading, and never offers the device itself', async () => {
    show(device(LAMP, 'Lamp'))
    fireEvent.click(screen.getByRole('button', { name: 'Add trigger' }))
    expect(dialog().queryByRole('radio', { name: /Lamp/ })).toBeNull()
    fireEvent.click(dialog().getByRole('radio', { name: /Front door/ }))
    const readings = within(screen.getByTestId('trigger-state')).getAllByRole('option')
    expect(readings.map((o) => o.textContent)).toEqual([
      'When Front door opens',
      'When Front door closes',
      'When Front door is tampered with',
      'When the tamper alert on Front door clears',
    ])
    expect(save()).toHaveProperty('disabled', true)
    expect(screen.getByTestId('trigger-missing').textContent).toContain('what starts the link')
    fireEvent.click(screen.getByText('When Front door closes'))
    fireEvent.click(save())
    expect(await written(create)).toEqual({
      targetDeviceId: LAMP,
      action: { actionId: 'switch.on' },
      sources: [becomes(DOOR, 'contact', 'entryOpen', false)],
    })
  })

  it('a device whose capabilities are not read yet is said to be checked, not to have nothing', () => {
    caps.current = undefined
    show(device(LAMP, 'Lamp'))
    addFrom(/Front door/)
    expect(within(screen.getByTestId('trigger-state')).getByRole('status')).toBeTruthy()
    expect(screen.queryByText(/reports nothing/)).toBeNull()
    expect(save()).toHaveProperty('disabled', true)
  })

  it('the row says the state in words, and an edit of the action keeps the reading', async () => {
    const source = becomes(DOOR, 'contact', 'entryOpen', true)
    stored.current = [
      instance('door', {
        targetDeviceId: LAMP,
        action: { actionId: 'switch.on' },
        onForSeconds: 60,
        sources: [source],
      }),
    ]
    show(device(LAMP, 'Lamp'))
    expect(screen.getAllByTestId('line').at(-1)?.textContent).toContain('When Front door opens')
    fireEvent.click(screen.getByRole('button', { name: /Edit the trigger from .*Front door/ }))
    turnOff('Never')
    fireEvent.click(save())
    expect(await written(update)).toEqual({
      targetDeviceId: LAMP,
      action: { actionId: 'switch.on' },
      sources: [source],
    })
  })

  it('a door that opens can turn the light off when it closes again, and the row says so', async () => {
    const source = becomes(DOOR, 'contact', 'entryOpen', true)
    stored.current = [
      instance('door', {
        targetDeviceId: LAMP,
        action: { actionId: 'switch.on' },
        onForSeconds: 60,
        sources: [source],
      }),
    ]
    show(device(LAMP, 'Lamp'))
    fireEvent.click(screen.getByRole('button', { name: /Edit the trigger from .*Front door/ }))
    fireEvent.click(screen.getByTestId('trigger-turn-off'))
    const readings = screen.getByTestId('trigger-state')
    const offered = screen.getAllByRole('option').filter((o) => !readings.contains(o))
    expect(offered.map((o) => o.textContent)).toEqual([
      'Never',
      'After a time',
      'When it closes again',
    ])
    fireEvent.click(screen.getByRole('option', { name: 'When it closes again' }))
    fireEvent.click(save())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getAllByTestId('line').at(-1)?.textContent).toContain('after it closes again')
    expect(await written(update)).toEqual({
      targetDeviceId: LAMP,
      action: { actionId: 'switch.on' },
      onForSeconds: 60,
      onForSourceEnds: true,
      sources: [source],
    })
  })

  it('a stored "when it closes again" stays through an edit, and goes with "after a time"', async () => {
    const source = becomes(DOOR, 'contact', 'entryOpen', true)
    stored.current = [
      instance('door', {
        targetDeviceId: LAMP,
        action: { actionId: 'switch.on' },
        onForSeconds: 60,
        onForSourceEnds: true,
        sources: [source],
      }),
    ]
    show(device(LAMP, 'Lamp'))
    fireEvent.click(screen.getByRole('button', { name: /Edit the trigger from .*Front door/ }))
    expect(screen.getByTestId('trigger-turn-off').textContent).toContain('When it closes again')
    turnOff('After a time')
    fireEvent.click(save())
    expect(await written(update)).toEqual({
      targetDeviceId: LAMP,
      action: { actionId: 'switch.on' },
      onForSeconds: 60,
      sources: [source],
    })
  })

  it('a door that already starts one link may start the opposite one', () => {
    stored.current = [
      instance('door', {
        targetDeviceId: LAMP,
        action: { actionId: 'switch.on' },
        sources: [becomes(DOOR, 'contact', 'entryOpen', true)],
      }),
    ]
    show(device(LAMP, 'Lamp'))
    fireEvent.click(screen.getByRole('button', { name: 'Add trigger' }))
    expect(dialog().getByRole('radio', { name: /Front door/ })).toBeTruthy()
  })

  it('says what happens when two switches follow each other, and saves them', () => {
    stored.current = [
      instance('back', {
        targetDeviceId: PLUG,
        action: { actionId: 'switch.on' },
        sources: [becomes(LAMP, 'switch', 'on', true)],
      }),
    ]
    show(device(LAMP, 'Lamp'))
    addFrom(/Plug/)
    fireEvent.click(screen.getByText('When Plug turns on'))
    expect(screen.getByTestId('trigger-follow')).toBeTruthy()
    expect(save()).toHaveProperty('disabled', false)
  })

  it('refuses a link that closes an endless circle, and names who is in it', () => {
    stored.current = [
      instance('restart', {
        targetDeviceId: PLUG,
        action: { actionId: 'switch.on' },
        onForSeconds: 60,
        sources: [becomes(LAMP, 'switch', 'on', false)],
      }),
    ]
    show(device(LAMP, 'Lamp'))
    addFrom(/Plug/)
    fireEvent.click(screen.getByText('When Plug turns off'))
    expect(screen.queryByTestId('trigger-endless')).toBeNull()
    turnOff('After a time')
    const said = screen.getByTestId('trigger-endless').textContent ?? ''
    expect(said).toContain('Lamp')
    expect(said).toContain('Plug')
    expect(save()).toHaveProperty('disabled', true)
  })

  it('another device in an edit starts with no reading picked, and cannot be saved as it is', () => {
    stored.current = [
      instance('plug', {
        targetDeviceId: LAMP,
        action: { actionId: 'switch.on' },
        sources: [becomes(PLUG, 'switch', 'on', true)],
      }),
    ]
    show(device(LAMP, 'Lamp'))
    fireEvent.click(screen.getByRole('button', { name: /Edit the trigger from .*Plug/ }))
    expect(save()).toHaveProperty('disabled', false)
    fireEvent.click(dialog().getByRole('radio', { name: /Front door/ }))
    expect(
      within(screen.getByTestId('trigger-state')).queryByRole('option', { selected: true }),
    ).toBeNull()
    expect(screen.getByTestId('trigger-missing').textContent).toContain('what starts the link')
    expect(save()).toHaveProperty('disabled', true)
  })

  it('checks the circle too when a shared link is edited from the row of its button', () => {
    stored.current = [
      instance('back', {
        targetDeviceId: PLUG,
        action: { actionId: 'switch.on' },
        onForSeconds: 60,
        sources: [becomes(LAMP, 'switch', 'on', false)],
      }),
      instance('shared', {
        targetDeviceId: LAMP,
        action: { actionId: 'switch.on' },
        sources: [{ kind: 'device-fired', deviceId: DOOR }, becomes(PLUG, 'switch', 'on', false)],
      }),
    ]
    show(device(LAMP, 'Lamp'))
    fireEvent.click(screen.getByRole('button', { name: /Edit the trigger from .*Front door/ }))
    expect(screen.queryByTestId('trigger-endless')).toBeNull()
    turnOff('After a time')
    expect(screen.getByTestId('trigger-endless')).toBeTruthy()
    expect(save()).toHaveProperty('disabled', true)
  })

  it('is not saved while the other links are not read: it cannot be checked yet', () => {
    for (const status of ['pending', 'error'] as const) {
      everyLink.status = status
      show(device(LAMP, 'Lamp'))
      addFrom(/Plug/)
      expect(screen.queryByTestId('trigger-unchecked')).toBeNull()
      fireEvent.click(screen.getByText('When Plug turns on'))
      const said = screen.getByTestId('trigger-unchecked').textContent
      expect(said).toBe(
        status === 'pending'
          ? 'Cannot be saved yet: the other links are still being read, to check that this one does not go round in a circle.'
          : 'Cannot be saved: the other links could not be read, so it is not known whether this one would go round in a circle.',
      )
      expect(save()).toHaveProperty('disabled', true)
      cleanup()
      window.history.replaceState(null, '', '/')
    }
  })

  it('after a failed read it can be tried again, and what was picked is kept', async () => {
    everyLink.status = 'error'
    show(device(LAMP, 'Lamp'))
    addFrom(/Plug/)
    fireEvent.click(screen.getByText('When Plug turns on'))
    refetch.mockClear()
    refetch.mockImplementationOnce(async () => {
      everyLink.status = 'success'
      for (const draw of everyLink.drawn) draw()
    })
    fireEvent.click(dialog().getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByTestId('trigger-unchecked')).toBeNull())
    expect(dialog().getByRole('option', { selected: true }).textContent).toBe('When Plug turns on')
    expect(save()).toHaveProperty('disabled', false)
  })

  it('says of a pair that toggles that the pause ends with nothing sent', () => {
    stored.current = [
      instance('back', {
        targetDeviceId: PLUG,
        action: { actionId: 'switch.toggle' },
        sources: [becomes(LAMP, 'switch', 'on', true)],
      }),
    ]
    show(device(LAMP, 'Lamp'))
    addFrom(/Plug/)
    fireEvent.click(screen.getByText('When Plug turns on'))
    expect(screen.getByTestId('trigger-follow').textContent).toContain('does nothing when')
  })
})
