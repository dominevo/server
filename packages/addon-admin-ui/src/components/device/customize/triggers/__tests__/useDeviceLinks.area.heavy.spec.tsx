/** A camera link limited to areas of the picture, through the section and its dialog (planning#1710). */
import {
  type DeviceInfo,
  DeviceType,
  type LinkedTriggerActionParams,
  type LinkedTriggerSource,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  readRecipeLiteral,
} from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import { CustomizeDraftProvider } from '../../customize-draft'

const LAMP = 20
const YARD = 21
const PORCH = 22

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
/** What each camera answers about its areas; `pending` and `error` are a read without an answer. */
const areas = vi.hoisted((): { current: ReadonlyMap<number, unknown> } => ({ current: new Map() }))
const stored = vi.hoisted((): { current: readonly unknown[] } => ({ current: [] }))
const create = vi.fn(async (_input: { block: { code: string } }) => ({}))
const update = vi.fn(async (_input: { block: { code: string } }) => ({ block: { updatedAt: 9 } }))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useDeviceStateGetCapSlice: () => ({ status: 'pending', data: undefined }),
    useZonesListZones: ({ deviceId }: { deviceId: number }) => {
      const answer = areas.current.get(deviceId)
      return Array.isArray(answer)
        ? { status: 'success', data: answer }
        : { status: answer === 'error' ? 'error' : 'pending', data: undefined }
    },
    useDeviceManagerListAreas: () => ({ data: [] }),
    useCoreBlocksGetTraces: () => ({ data: { traces: [], lastError: null }, error: null }),
    useCoreBlocksListTemplateInstances: () => ({
      status: 'success',
      data: { instances: stored.current },
      refetch: vi.fn(async () => undefined),
    }),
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
  useCommandableDevices: () => ({ kind: 'known', value: new Set([20]) }),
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

const zone = (id: string, name: string, kind = 'polygon') => ({ id, name, kind, polygon: [] })
const camera = (deviceIds: number[], zones?: string[]): LinkedTriggerSource => ({
  kind: 'detection',
  deviceIds,
  subjects: [{ macro: 'person' }],
  ...(zones === undefined ? {} : { zones }),
})
const link = (
  sources: LinkedTriggerSource[],
  more: Partial<LinkedTriggerActionParams> = {},
): void => {
  stored.current = [
    {
      blockId: 'one',
      updatedAt: 1,
      name: 'one',
      enabled: true,
      templateId: 'builtin:linked-trigger',
      values: linkedTriggerActionValues({
        targetDeviceId: LAMP,
        action: { actionId: 'switch.on' },
        onForSeconds: 120,
        sources,
        ...more,
      }),
    },
  ]
}
const dialog = () => within(screen.getByRole('dialog'))
const areaBox = () => within(dialog().getByTestId('trigger-areas'))
const chip = (name: string) => areaBox().getByRole('button', { name })
const line = () => screen.getAllByTestId('line').at(-1)
const edit = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`edit.*${name}`, 'i') }))
}
const saveDialog = (): void => {
  fireEvent.click(dialog().getByRole('button', { name: /^Save$/i }))
}
const written = async (from: typeof create | typeof update) => {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
  await waitFor(() => expect(from).toHaveBeenCalledTimes(1))
  const read = readRecipeLiteral(from.mock.calls[0]?.[0].block.code ?? '')
  const found = read.status === 'recipe' ? read.recipe.template : undefined
  return found === undefined ? null : linkedTriggerActionParamsOf(found.values)
}
const LAMP_DEVICE = device(LAMP, 'Lamp')

/** Pick in the "Turn off" row of the open dialog. */
function turnOff(name: string): void {
  fireEvent.click(screen.getByTestId('trigger-turn-off'))
  fireEvent.click(screen.getByRole('option', { name }))
}

describe('a camera link limited to areas', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
    FLEET.current = [
      listed(LAMP, 'Lamp', 'switch'),
      listed(YARD, 'Yard camera', 'camera'),
      listed(PORCH, 'Porch camera', 'camera'),
    ]
    caps.current = new Map([[LAMP, ['switch']]])
    areas.current = new Map<number, unknown>([
      [YARD, [zone('gate', 'Main gate'), zone('road', 'Road'), zone('line', 'Line', 'tripwire')]],
      [PORCH, []],
    ])
    stored.current = []
    create.mockClear()
    update.mockClear()
  })

  it('a row names the area as it is called now, and when the link goes off', () => {
    link([camera([YARD], ['gate'])], { onForAreaEmpty: true })
    show(LAMP_DEVICE)
    expect(line()).toHaveTextContent('Person in Main gate')
    expect(line()).toHaveTextContent('off again 2m after the area is empty')
  })

  it('a row whose area was deleted says the link no longer starts there', () => {
    link([camera([YARD], ['old'])])
    show(LAMP_DEVICE)
    expect(within(line() ?? document.body).getByRole('alert')).toHaveTextContent(
      /area was deleted.*no longer starts/i,
    )
  })

  it('an area that could not be read is not called deleted', () => {
    link([camera([YARD], ['gate'])])
    for (const answer of ['pending', 'error']) {
      areas.current = new Map([[YARD, answer]])
      show(LAMP_DEVICE)
      expect(line()).not.toHaveTextContent(/deleted/i)
      expect(line()).toHaveTextContent(answer === 'error' ? /could not be read/ : /Reading/)
      cleanup()
    }
  })

  it('offers the closed areas of the camera, none picked; a pick and the empty area are saved', async () => {
    show(LAMP_DEVICE)
    fireEvent.click(screen.getByRole('button', { name: 'Add trigger' }))
    fireEvent.click(dialog().getByRole('radio', { name: /Yard camera/ }))
    expect(areaBox().getByText(/the whole picture counts/i)).toBeInTheDocument()
    expect(areaBox().queryByRole('button', { name: 'Line' })).toBeNull()
    const offered = (): readonly (string | null)[] => {
      fireEvent.click(dialog().getByTestId('trigger-turn-off'))
      const names = screen.getAllByRole('option').map((o) => o.textContent)
      fireEvent.click(dialog().getByTestId('trigger-turn-off'))
      return names
    }
    expect(offered()).toEqual(['Never', 'After a time'])
    fireEvent.click(chip('Road'))
    expect(offered()).toEqual(['Never', 'After a time', 'When the area is empty'])
    turnOff('When the area is empty')
    saveDialog()
    const params = await written(create)
    expect(params?.sources).toEqual([camera([YARD], ['road'])])
    expect(params?.onForAreaEmpty).toBe(true)
  })

  it('no area picked stores none', async () => {
    show(LAMP_DEVICE)
    fireEvent.click(screen.getByRole('button', { name: 'Add trigger' }))
    fireEvent.click(dialog().getByRole('radio', { name: /Yard camera/ }))
    saveDialog()
    expect((await written(create))?.sources).toEqual([camera([YARD])])
  })

  it('a camera without areas leads to where they are drawn', () => {
    show(LAMP_DEVICE)
    fireEvent.click(screen.getByRole('button', { name: 'Add trigger' }))
    fireEvent.click(dialog().getByRole('radio', { name: /Porch camera/ }))
    expect(areaBox().getByRole('link')).toHaveAttribute(
      'href',
      `/devices/${PORCH}?tab=detection-pipeline&sub=zones`,
    )
  })

  it('a deleted area stays in the link until it is taken out', async () => {
    link([camera([YARD], ['old'])], { onForAreaEmpty: true })
    show(LAMP_DEVICE)
    edit('Yard camera')
    expect(areaBox().getByRole('alert')).toHaveTextContent(/does not start/)
    fireEvent.click(chip('Deleted area'))
    expect(areaBox().getByText(/the whole picture counts/i)).toBeInTheDocument()
    saveDialog()
    const params = await written(update)
    expect(params?.sources).toEqual([camera([YARD])])
    expect(params).not.toHaveProperty('onForAreaEmpty')
  })

  it('an edit of something else keeps a deleted area and the empty-area choice', async () => {
    link([camera([YARD], ['old'])], { onForAreaEmpty: true })
    show(LAMP_DEVICE)
    edit('Yard camera')
    fireEvent.click(dialog().getByRole('button', { name: 'Vehicle' }))
    saveDialog()
    const params = await written(update)
    expect(params?.sources).toMatchObject([{ deviceIds: [YARD], zones: ['old'] }])
    expect(params?.onForAreaEmpty).toBe(true)
  })
})
