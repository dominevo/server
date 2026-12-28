/**
 * "Controls": the links a device's own events fire, edited from that device
 * (D1251). The hub here is a small stand-in that keeps the stored automations and
 * refuses a write whose stamp is not the stored one, as the real one does.
 */
import {
  type DeviceInfo,
  DeviceType,
  type LinkedTriggerActionParams,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  readRecipeLiteral,
  type TemplateInstance,
} from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import { CustomizeDraftProvider } from '../../customize-draft'

const BASE = {
  addonId: 'demo',
  location: 'Room',
  role: null,
  disabled: false,
  parentDeviceId: null,
  online: true,
  features: [],
  isCamera: false,
  config: {},
}
const REMOTE: DeviceInfo = {
  ...BASE,
  id: 1,
  name: 'Remote',
  stableId: 'remote',
  type: DeviceType.Button,
}
/** A dimmer whose own keys fire events: both ends of links. */
const DIMMER: DeviceInfo = {
  ...BASE,
  id: 2,
  name: 'Dimmer',
  stableId: 'dimmer',
  type: DeviceType.Light,
}
const STOVE: DeviceInfo = {
  ...BASE,
  id: 3,
  name: 'Stove',
  stableId: 'stove',
  type: DeviceType.Switch,
}

function link(
  blockId: string,
  params: Partial<LinkedTriggerActionParams> & { readonly targetDeviceId: number },
): TemplateInstance {
  return {
    blockId,
    name: blockId,
    enabled: true,
    updatedAt: 10,
    templateId: 'builtin:linked-trigger',
    values: linkedTriggerActionValues({
      action: { actionId: 'switch.toggle' },
      sources: [{ kind: 'device-fired', deviceId: 1, eventIds: ['PRESS'] }],
      ...params,
    }),
  }
}
const REMOTE_STOVE = link('remote-stove', { targetDeviceId: 3 })
const SHARED = link('shared', {
  targetDeviceId: 2,
  sources: [
    { kind: 'device-fired', deviceId: 1, eventIds: ['PRESS'] },
    { kind: 'device-fired', deviceId: 9, eventIds: ['PRESS'] },
  ],
})
const DIMMER_STOVE = link('dimmer-stove', {
  targetDeviceId: 3,
  sources: [{ kind: 'device-fired', deviceId: 2, eventIds: ['PRESS'] }],
})

const hub = vi.hoisted(() => {
  const state: {
    stored: TemplateInstance[]
    refuse: string | null
    allError: string | null
    log: string[]
    /** Every write asked, refused ones included, as `<block>@<stamp it named>`. */
    sent: string[]
    refuseEnable: boolean
  } = { stored: [], refuse: null, allError: null, log: [], sent: [], refuseEnable: false }
  return state
})

function checked(blockId: string, stamp: number): TemplateInstance {
  hub.sent.push(`${blockId}@${String(stamp)}`)
  if (hub.refuse === blockId) throw new Error(`refused ${blockId}`)
  const found = hub.stored.find((i) => i.blockId === blockId)
  if (found === undefined) throw new Error(`gone ${blockId}`)
  if (found.updatedAt !== stamp) throw new Error(`stale ${blockId}`)
  return found
}
function put(next: TemplateInstance): { block: { updatedAt: number } } {
  hub.stored = hub.stored.map((i) => (i.blockId === next.blockId ? next : i))
  return { block: { updatedAt: next.updatedAt } }
}
function valuesIn(code: string): TemplateInstance['values'] {
  const read = readRecipeLiteral(code)
  const template = read.status === 'recipe' ? read.recipe.template : undefined
  if (template === undefined) throw new Error('no template in the code')
  return template.values
}
const paramsOf = (blockId: string): LinkedTriggerActionParams | null => {
  const found = hub.stored.find((i) => i.blockId === blockId)
  return found === undefined ? null : linkedTriggerActionParamsOf(found.values)
}

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useDeviceStateGetCapSlice: () => ({
      status: 'success',
      data: {
        eventTypes: ['PRESS', 'HOLD'],
        vocabulary: [
          { id: 'PRESS', label: 'Short press' },
          { id: 'HOLD', label: 'Long press' },
        ],
        lastEvent: null,
        eventCountSinceStart: 0,
      },
    }),
    useDeviceManagerListAreas: () => ({ data: [] }),
    useCoreBlocksGetTraces: () => ({ data: { traces: [], lastError: null }, error: null }),
    useCoreBlocksListTemplateInstances: ({ deviceId }: { deviceId?: number }) => {
      const refetch = async () => undefined
      if (deviceId === undefined && hub.allError !== null) {
        return { status: 'error', data: undefined, error: { message: hub.allError }, refetch }
      }
      const instances = hub.stored.filter(
        (i) =>
          deviceId === undefined ||
          linkedTriggerActionParamsOf(i.values)?.targetDeviceId === deviceId,
      )
      return { status: 'success', data: { instances }, error: null, refetch }
    },
    useCoreBlocksCreate: () => ({
      mutateAsync: async ({ block }: { block: { name: string; code: string } }) => {
        hub.log.push(`create ${block.name}`)
        hub.stored = [
          ...hub.stored,
          { ...REMOTE_STOVE, blockId: 'created', name: block.name, values: valuesIn(block.code) },
        ]
        return {}
      },
    }),
    useCoreBlocksUpdate: () => ({
      mutateAsync: async (input: {
        blockId: string
        block: { code: string }
        expectedUpdatedAt: number
      }) => {
        const found = checked(input.blockId, input.expectedUpdatedAt)
        hub.log.push(`update ${input.blockId}`)
        return put({
          ...found,
          values: valuesIn(input.block.code),
          updatedAt: found.updatedAt + 1,
        })
      },
    }),
    useCoreBlocksDelete: () => ({
      mutateAsync: async (input: { blockId: string; expectedUpdatedAt: number }) => {
        checked(input.blockId, input.expectedUpdatedAt)
        hub.log.push(`delete ${input.blockId}`)
        hub.stored = hub.stored.filter((i) => i.blockId !== input.blockId)
        return {}
      },
    }),
    useCoreBlocksSetEnabled: () => ({
      mutateAsync: async (input: {
        blockId: string
        enabled: boolean
        expectedUpdatedAt: number
      }) => {
        const found = checked(input.blockId, input.expectedUpdatedAt)
        if (hub.refuseEnable) throw new Error('refused enable')
        hub.log.push(`enable ${input.blockId} ${String(input.enabled)}`)
        return put({ ...found, enabled: input.enabled, updatedAt: found.updatedAt + 1 })
      },
    }),
  }
})
const CAPS = vi.hoisted(
  () =>
    new Map<number, readonly string[]>([
      [1, ['event-emitter']],
      [2, ['event-emitter', 'switch']],
      [3, ['switch']],
    ]),
)
vi.mock('../../../../device-do-action/use-device-bound-caps', () => ({
  useDevicesBoundCaps: () => ({ data: CAPS }),
}))
vi.mock('../../assignments/use-cap-index', () => ({
  useCapIndex: () => ({ kind: 'known', value: CAPS }),
}))
vi.mock('../../assignments/use-devices-with-caps', () => ({
  useDevicesWithCaps: () => ({ kind: 'known', value: new Set() }),
}))
vi.mock('../../assignments/use-commandable-devices', () => ({
  useCommandableDevices: () => ({ kind: 'known', value: new Set([2, 3]) }),
}))
vi.mock('../../assignments/use-source-candidates', () => ({
  useCandidateDevices: () => ({
    kind: 'known',
    value: [REMOTE, DIMMER, STOVE].map((d) => ({ ...d, integration: 'Demo' })),
  }),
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

function Harness({ device }: { readonly device: DeviceInfo }): ReactNode {
  const links = useDeviceLinks(device)
  const states = { target: links.triggeredBy, source: links.controls }
  return (
    <div>
      {(['target', 'source'] as const).map((side) => (
        <section key={side} data-testid={side}>
          {states[side].lines.map((line, i) => (
            <div key={`${line.kind}-${String(i)}`} data-testid="line">
              <TriggerItem line={line} />
              <TriggerValue line={line} />
              <TriggerSource line={line} states={states} />
              <TriggerButtons line={line} states={states} />
            </div>
          ))}
          {states[side].canAdd && (
            <button type="button" onClick={states[side].openAdd}>
              {`add ${side}`}
            </button>
          )}
          {states[side].dialog}
        </section>
      ))}
    </div>
  )
}

/** Renders the device's links; the returned function renders again, as a refetch does. */
function show(device: DeviceInfo): () => void {
  const client = new QueryClient()
  const page = () => (
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ConfirmDialogProvider>
          <CustomizeDraftProvider order={['triggers', 'controls']}>
            <Harness device={device} />
          </CustomizeDraftProvider>
        </ConfirmDialogProvider>
      </QueryClientProvider>
    </MemoryRouter>
  )
  const { rerender } = render(page())
  return () => rerender(page())
}
const side = (name: 'target' | 'source') => within(screen.getByTestId(name))
const dialog = () => within(screen.getByRole('dialog'))
const actionSection = () => within(dialog().getByTestId('trigger-action'))
const saveButton = () => dialog().getByRole('button', { name: /^Save$/i })
async function saveDialog(): Promise<void> {
  fireEvent.click(saveButton())
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
function savePage(): void {
  fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
}
async function removeRow(name: string): Promise<void> {
  fireEvent.click(side('source').getByRole('button', { name: `Remove ${name}` }))
  const ask = await screen.findByRole('dialog')
  fireEvent.click(within(ask).getByRole('button', { name: /^Remove/i }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}

beforeEach(() => {
  CAPS.set(3, ['switch'])
  window.history.replaceState(null, '', '/')
  hub.stored = [REMOTE_STOVE, SHARED, DIMMER_STOVE]
  hub.refuse = null
  hub.allError = null
  hub.log = []
  hub.sent = []
  hub.refuseEnable = false
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true
    }
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false
    }
  }
})

describe('Controls: when it shows', () => {
  it('lists what this device fires: the commanded device, the event and the action by name', () => {
    show(REMOTE)
    const rows = side('source').getAllByTestId('line').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('Stove')
    expect(rows[0]?.textContent).toContain('Short press')
    expect(rows[0]?.textContent).not.toContain('switch.toggle')
    expect(rows[1]?.textContent).toContain('Dimmer')
    expect(side('target').queryAllByTestId('line')).toHaveLength(0)
  })

  it('is there with Add and "None" on an event source that fires nothing yet', () => {
    hub.stored = []
    show(REMOTE)
    expect(side('source').getAllByTestId('line')).toHaveLength(2)
    expect(side('source').getByRole('button', { name: 'add source' })).toBeTruthy()
  })

  it('is there on a switch: turning on and off is something a link can start from', () => {
    show(STOVE)
    expect(side('source').getByRole('button', { name: 'add source' })).toBeTruthy()
  })

  it('is absent on a device with no event and no two-state reading, which still lists what commands it', () => {
    CAPS.set(3, ['brightness'])
    show(STOVE)
    expect(side('source').queryAllByTestId('line')).toHaveLength(0)
    expect(side('target').getAllByTestId('line')).toHaveLength(3)
  })

  it('a device at both ends shows both sections, each link once', () => {
    show(DIMMER)
    expect(side('target').getAllByTestId('line').slice(1)).toHaveLength(2)
    expect(side('source').getAllByTestId('line').slice(1)).toHaveLength(1)
    expect(side('source').getByText('Stove')).toBeTruthy()
  })

  it('links that could not be read are said to be so, never "None"', () => {
    hub.allError = 'offline'
    show(REMOTE)
    expect(side('source').getByRole('alert').textContent).toContain('offline')
    expect(side('source').queryByRole('button', { name: 'add source' })).toBeNull()
  })
})

describe('Controls: the same dialog, turned around', () => {
  it('Add fixes this device as the source, asks which device to command, then its action', async () => {
    hub.stored = []
    show(REMOTE)
    fireEvent.click(side('source').getByRole('button', { name: 'add source' }))
    expect(dialog().getByTestId('control-own-source').textContent).toContain('Remote')
    expect(within(dialog().getByTestId('trigger-source')).queryAllByRole('radio')).toHaveLength(0)
    expect(dialog().queryByTestId('trigger-action-select')).toBeNull()
    expect(saveButton()).toHaveProperty('disabled', true)

    // Only the devices something can command, never this one.
    expect(actionSection().getAllByRole('radio')).toHaveLength(2)
    fireEvent.click(actionSection().getByRole('radio', { name: /Stove/ }))
    expect(dialog().getByTestId('trigger-action-select')).toBeTruthy()
    fireEvent.click(dialog().getByRole('button', { name: 'Short press' }))
    await saveDialog()
    expect(hub.log).toEqual([])

    savePage()
    await waitFor(() => expect(hub.log).toEqual(['create Remote → Stove']))
    expect(paramsOf('created')).toMatchObject({
      targetDeviceId: 3,
      action: { actionId: 'switch.toggle' },
      sources: [{ kind: 'device-fired', deviceId: 1, eventIds: ['PRESS'] }],
    })
  })

  it('an edit can move the link to another device, and writes only that block', async () => {
    hub.stored = [REMOTE_STOVE]
    show(REMOTE)
    fireEvent.click(side('source').getByRole('button', { name: /Edit.*Stove/ }))
    fireEvent.click(actionSection().getByRole('radio', { name: /Dimmer/ }))
    await saveDialog()
    savePage()
    await waitFor(() => expect(hub.log).toEqual(['update remote-stove']))
    expect(paramsOf('remote-stove')?.targetDeviceId).toBe(2)
    expect(paramsOf('remote-stove')?.sources).toEqual([
      { kind: 'device-fired', deviceId: 1, eventIds: ['PRESS'] },
    ])
  })

  it('an edit saved untouched is not a change', async () => {
    show(REMOTE)
    fireEvent.click(side('source').getByRole('button', { name: /Edit.*Stove/ }))
    await saveDialog()
    expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull()
  })

  it('says the action is shared when other devices fire the same link, and only then', () => {
    show(REMOTE)
    fireEvent.click(side('source').getByRole('button', { name: /Edit.*Dimmer/ }))
    expect(dialog().getByTestId('control-shared-note').textContent).toMatch(/1/)
  })

  it('a link with one source carries no such note', () => {
    show(REMOTE)
    fireEvent.click(side('source').getByRole('button', { name: /Edit.*Stove/ }))
    expect(dialog().queryByTestId('control-shared-note')).toBeNull()
  })
})

describe('Controls: switch and remove', () => {
  it('removing takes this device out of a shared link and deletes one it alone fired', async () => {
    show(REMOTE)
    await removeRow('Dimmer')
    await removeRow('Stove')
    expect(hub.log).toEqual([])
    savePage()
    await waitFor(() => expect(hub.log).toEqual(['delete remote-stove', 'update shared']))
    expect(paramsOf('shared')?.sources).toEqual([
      { kind: 'device-fired', deviceId: 9, eventIds: ['PRESS'] },
    ])
  })

  it('an edit and a switch of one link are two writes, the second with the first one’s stamp', async () => {
    hub.stored = [REMOTE_STOVE]
    show(REMOTE)
    fireEvent.click(side('source').getByRole('button', { name: /Edit.*Stove/ }))
    fireEvent.click(dialog().getByRole('button', { name: 'Long press' }))
    await saveDialog()
    fireEvent.click(side('source').getByRole('switch'))
    savePage()
    // The stand-in hub refuses a stale stamp: both landing is the proof.
    await waitFor(() =>
      expect(hub.log).toEqual(['update remote-stove', 'enable remote-stove false']),
    )
  })

  it('one Save writes the changes of both sections', async () => {
    hub.stored = [link('remote-dimmer', { targetDeviceId: 2 }), DIMMER_STOVE]
    show(DIMMER)
    fireEvent.click(side('target').getByRole('switch'))
    fireEvent.click(side('source').getByRole('switch'))
    savePage()
    await waitFor(() =>
      expect(hub.log).toEqual(['enable remote-dimmer false', 'enable dimmer-stove false']),
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull())
  })

  it('a refusal in one section keeps its change pending and does not stop the other', async () => {
    hub.stored = [link('remote-dimmer', { targetDeviceId: 2 }), DIMMER_STOVE]
    hub.refuse = 'remote-dimmer'
    show(DIMMER)
    fireEvent.click(side('target').getByRole('switch'))
    fireEvent.click(side('source').getByRole('switch'))
    savePage()
    await waitFor(() => expect(hub.log).toEqual(['enable dimmer-stove false']))
    expect(await screen.findByText(/refused remote-dimmer/)).toBeTruthy()
    // Pressed again once the hub accepts: only the refused change is left to write.
    hub.refuse = null
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Save$/i })).toHaveProperty('disabled', false),
    )
    savePage()
    await waitFor(() =>
      expect(hub.log).toEqual(['enable dimmer-stove false', 'enable remote-dimmer false']),
    )
  })

  it('a delete that landed before a refusal is not sent again', async () => {
    show(REMOTE)
    await removeRow('Dimmer')
    await removeRow('Stove')
    hub.refuse = 'shared'
    savePage()
    expect(await screen.findByText(/refused shared/)).toBeTruthy()
    hub.refuse = null
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Save$/i })).toHaveProperty('disabled', false),
    )
    savePage()
    await waitFor(() => expect(hub.log).toEqual(['delete remote-stove', 'update shared']))
  })
})

describe('a link someone else changed while this page held an edit of it', () => {
  /** Someone else's save of the block: another action, a newer stamp. */
  function changedElsewhere(blockId: string): void {
    hub.stored = hub.stored.map((i) =>
      i.blockId === blockId ? { ...link(blockId, { ...paramsIn(i), ...OTHER }), updatedAt: 20 } : i,
    )
  }
  const OTHER = { onForSeconds: 60, action: { actionId: 'switch.on' } }
  const paramsIn = (i: TemplateInstance): LinkedTriggerActionParams => {
    const params = linkedTriggerActionParamsOf(i.values)
    if (params === null) throw new Error('unreadable fixture')
    return params
  }
  const saveEnabled = () =>
    waitFor(() =>
      expect(screen.getByRole('button', { name: /^Save$/i })).toHaveProperty('disabled', false),
    )

  /** The refused Save: it named the stamp the edit started from, and their change is intact. */
  async function expectRefused(blockId: string): Promise<void> {
    const theirs = hub.stored
    savePage()
    expect(await screen.findByText(new RegExp(`stale ${blockId}`))).toBeTruthy()
    expect(hub.sent).toEqual([`${blockId}@10`])
    expect(hub.stored).toEqual(theirs)
    // Pressing Save again does not turn the refusal into an overwrite.
    await saveEnabled()
    savePage()
    await waitFor(() => expect(hub.sent).toEqual([`${blockId}@10`, `${blockId}@10`]))
    await saveEnabled()
    expect(hub.stored).toEqual(theirs)
    expect(hub.log).toEqual([])
  }

  it.each([
    ['Triggered by', DIMMER, 'target'],
    ['Controls', REMOTE, 'source'],
  ] as const)('%s: a switch is refused with the stamp it was made from', async (_n, device, at) => {
    hub.stored = [link('l', { targetDeviceId: 2 })]
    const refresh = show(device)
    fireEvent.click(side(at).getByRole('switch'))
    changedElsewhere('l')
    refresh()
    await expectRefused('l')
  })

  it.each([
    ['Triggered by', DIMMER, 'target', /Edit.*Remote/],
    ['Controls', REMOTE, 'source', /Edit.*Dimmer/],
  ] as const)('%s: an edit is refused the same way', async (_n, device, at, edit) => {
    hub.stored = [link('l', { targetDeviceId: 2 })]
    const refresh = show(device)
    fireEvent.click(side(at).getByRole('button', { name: edit }))
    fireEvent.click(dialog().getByRole('button', { name: 'Long press' }))
    await saveDialog()
    changedElsewhere('l')
    refresh()
    await expectRefused('l')
  })

  it('an edit whose dialog was open when the change arrived is refused too', async () => {
    hub.stored = [REMOTE_STOVE]
    const refresh = show(REMOTE)
    fireEvent.click(side('source').getByRole('button', { name: /Edit.*Stove/ }))
    changedElsewhere('remote-stove')
    refresh()
    fireEvent.click(dialog().getByRole('button', { name: 'Long press' }))
    await saveDialog()
    await expectRefused('remote-stove')
  })

  it('a removal is refused, and the link stays', async () => {
    hub.stored = [REMOTE_STOVE]
    const refresh = show(REMOTE)
    await removeRow('Stove')
    changedElsewhere('remote-stove')
    refresh()
    await expectRefused('remote-stove')
  })

  it('after Discard, a new edit starts from their version and lands', async () => {
    hub.stored = [REMOTE_STOVE]
    const refresh = show(REMOTE)
    fireEvent.click(side('source').getByRole('switch'))
    changedElsewhere('remote-stove')
    refresh()
    await expectRefused('remote-stove')
    fireEvent.click(screen.getByRole('button', { name: /^Discard/i }))
    hub.sent = []
    fireEvent.click(side('source').getByRole('switch'))
    savePage()
    await waitFor(() => expect(hub.log).toEqual(['enable remote-stove false']))
    expect(hub.sent).toEqual(['remote-stove@20'])
    expect(paramsOf('remote-stove')?.onForSeconds).toBe(60)
  })

  it('two writes of one link name the first stamp, then the one the first write returned', async () => {
    hub.stored = [REMOTE_STOVE]
    show(REMOTE)
    fireEvent.click(side('source').getByRole('button', { name: /Edit.*Stove/ }))
    fireEvent.click(dialog().getByRole('button', { name: 'Long press' }))
    await saveDialog()
    fireEvent.click(side('source').getByRole('switch'))
    savePage()
    await waitFor(() => expect(hub.log).toHaveLength(2))
    expect(hub.sent).toEqual(['remote-stove@10', 'remote-stove@11'])
  })

  it('a second write refused after the first landed is retried with the stamp the first returned', async () => {
    hub.stored = [REMOTE_STOVE]
    hub.refuseEnable = true
    show(REMOTE)
    fireEvent.click(side('source').getByRole('button', { name: /Edit.*Stove/ }))
    fireEvent.click(dialog().getByRole('button', { name: 'Long press' }))
    await saveDialog()
    fireEvent.click(side('source').getByRole('switch'))
    savePage()
    expect(await screen.findByText(/refused enable/)).toBeTruthy()
    hub.refuseEnable = false
    await saveEnabled()
    savePage()
    await waitFor(() =>
      expect(hub.log).toEqual(['update remote-stove', 'enable remote-stove false']),
    )
    expect(hub.sent).toEqual(['remote-stove@10', 'remote-stove@11', 'remote-stove@11'])
  })
})
