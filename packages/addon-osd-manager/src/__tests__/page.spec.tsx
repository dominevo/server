import React from 'react'
/** @vitest-environment jsdom */
/**
 * OsdManagerPage — cameras DataTable + ItemFormDialog editor, and the
 * "Duplicate into…" flow.
 *
 * Partial-mock of `@dominevo/ui-library`: only the generated tRPC hooks this
 * page and its children call are stubbed; every presentational primitive
 * (Button, Select, Badge, ErrorBox, Dialog, …) keeps its real
 * implementation so the test exercises actual DOM structure.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { selectOption, selectOptionLabels } from '@dominevo/ui-library/testing'

const mockSetSlotBinding = vi.fn().mockResolvedValue({
  slot: {
    slotId: 'text-1',
    kind: 'text',
    readOnly: false,
    cameraEnabled: true,
    binding: null,
  },
  render: { slotId: 'text-1', outcome: 'written', text: 'hello' },
})
const mockSetVirtualLayer = vi.fn().mockResolvedValue({ layer: {}, line: null })
const mockRemoveVirtualLayer = vi.fn().mockResolvedValue({ success: true })
const VIRTUAL_LAYERS_BY_DEVICE: Record<number, unknown[]> = {
  1: [
    {
      id: 'vl-1',
      enabled: true,
      source: { kind: 'static', text: 'VIRTUAL-TEXT' },
      position: 'top-left',
      schedule: {
        windows: [{ days: [1, 2, 3], startMinute: 480, endMinute: 1020 }],
        timezone: 'Europe/Rome',
        invert: true,
      },
      conditions: { devices: [7, 9] },
    },
  ],
}
VIRTUAL_LAYERS_BY_DEVICE[2] = [
  {
    id: 'dup-1',
    enabled: true,
    source: { kind: 'static', text: 'DUP-ONE' },
    position: 'top-left',
  },
  {
    id: 'dup-2',
    enabled: true,
    source: { kind: 'static', text: 'DUP-TWO' },
    position: 'top-left',
  },
]
const mockConfirm = vi.fn()
const LOADING_DEVICES = new Set<number>()
const mockClearSlotBinding = vi.fn().mockResolvedValue({ success: true })
const mockPreviewSlot = vi.fn().mockResolvedValue({
  slotId: 'text-1',
  outcome: 'written',
  text: 'preview text',
})
const mockRenderDevice = vi.fn()
const mockPreviewTemplate = vi.fn()
const mockUpsertTemplate = vi.fn().mockResolvedValue({ success: true })
const mockCopyConfiguration = vi.fn().mockResolvedValue({ copied: 1, skipped: 0 })

const CAMERAS = [
  { id: 1, name: 'Front Door', isCamera: true, disabled: false, online: true },
  { id: 2, name: 'Back Yard', isCamera: true, disabled: false, online: true },
  { id: 3, name: 'Side Camera', isCamera: true, disabled: false, online: true },
  {
    id: 4,
    name: 'Not a camera',
    isCamera: false,
    disabled: false,
    online: true,
  },
]

const BINDINGS = [
  { deviceId: 1, entries: [{ capName: 'osd' }, { capName: 'streaming' }] },
  { deviceId: 2, entries: [{ capName: 'osd' }, { capName: 'streaming' }] },
  { deviceId: 3, entries: [{ capName: 'streaming' }] },
]

// deviceId -> slot fixtures. Front Door is fully bound (`enabled`), Back
// Yard has no active binding (`disabled`), Side Camera publishes no `osd`
// cap at all (`unsupported`).
const SLOTS_BY_DEVICE: Record<number, unknown[]> = {
  1: [
    {
      slotId: 'text-1',
      kind: 'text',
      readOnly: false,
      cameraEnabled: true,
      cameraText: 'old text',
      binding: {
        enabled: true,
        source: { kind: 'static', text: 'MARKED-VALUE' },
      },
    },
    {
      slotId: 'text-2',
      kind: 'text',
      readOnly: false,
      cameraEnabled: true,
      binding: {
        enabled: true,
        source: { kind: 'none' },
      },
    },
    {
      slotId: 'time-1',
      kind: 'timestamp',
      readOnly: true,
      cameraEnabled: true,
      binding: null,
    },
  ],
  2: [
    {
      slotId: 'text-1',
      kind: 'text',
      readOnly: false,
      cameraEnabled: true,
      binding: null,
    },
  ],
}

const refetchSpies = new Map<number, ReturnType<typeof vi.fn>>()
function refetchFor(deviceId: number) {
  let spy = refetchSpies.get(deviceId)
  if (!spy) {
    spy = vi.fn()
    refetchSpies.set(deviceId, spy)
  }
  return spy
}

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    DEVICE_TEMPLATE_DOCS_URL: 'https://dominevo.app/docs/day-to-day/device-templates',
    // The field's own behaviour is covered in ui-library; here only the handle the editor drives.
    DeviceTemplateField: ({
      handle,
      value,
      onChange,
      testId,
    }: {
      handle?: { current: { insertText: (text: string) => void } | null }
      value: string
      onChange: (next: string) => void
      testId: string
    }) => {
      const latest = React.useRef(value)
      latest.current = value
      if (handle !== undefined) {
        handle.current = {
          insertText: (text) => onChange(latest.current + text),
        }
      }
      return React.createElement('textarea', {
        'data-testid': `${testId}-input`,
        value,
        'aria-label': 'Text',
        onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value),
      })
    },
    useConfirm: () => mockConfirm,
    useDeviceManagerListAll: () => ({
      data: CAMERAS,
      isLoading: false,
      error: null,
    }),
    useDeviceManagerGetAllBindings: () => ({
      data: BINDINGS,
      isLoading: false,
      error: null,
    }),
    useOsdManagerGetDeviceOsd: (input: { deviceId: number }, opts: { enabled: boolean }) => {
      if (opts.enabled && LOADING_DEVICES.has(input.deviceId)) {
        return {
          data: undefined,
          isLoading: true,
          error: null,
          refetch: refetchFor(input.deviceId),
        }
      }
      if (!opts.enabled) {
        return {
          data: undefined,
          isLoading: false,
          error: null,
          refetch: refetchFor(input.deviceId),
        }
      }
      return {
        data: {
          supported: true,
          slots: SLOTS_BY_DEVICE[input.deviceId] ?? [],
          virtualLayers: VIRTUAL_LAYERS_BY_DEVICE[input.deviceId] ?? [],
        },
        isLoading: false,
        error: null,
        refetch: refetchFor(input.deviceId),
      }
    },
    useOsdManagerSetSlotBinding: () => ({
      mutateAsync: mockSetSlotBinding,
      isPending: false,
      error: null,
    }),
    useOsdManagerSetVirtualLayer: () => ({
      mutateAsync: mockSetVirtualLayer,
      isPending: false,
      error: null,
    }),
    useOsdManagerRemoveVirtualLayer: () => ({
      mutateAsync: mockRemoveVirtualLayer,
      isPending: false,
      error: null,
    }),
    useOsdManagerClearSlotBinding: () => ({
      mutateAsync: mockClearSlotBinding,
      isPending: false,
      error: null,
    }),
    useOsdManagerSetSlotCameraEnabled: () => ({
      mutateAsync: vi.fn().mockResolvedValue({ success: true }),
      isPending: false,
      error: null,
    }),
    useOsdManagerPreviewSlot: () => ({
      mutateAsync: mockPreviewSlot,
      isPending: false,
      error: null,
    }),
    useOsdManagerRenderDevice: () => ({
      mutate: mockRenderDevice,
      isPending: false,
      error: null,
    }),
    useOsdManagerListTemplates: () => ({
      data: { templates: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }),
    useOsdManagerPreviewTemplate: () => ({
      mutate: mockPreviewTemplate,
      data: { ok: true, text: '21°C', notes: [] },
      isPending: false,
      error: null,
    }),
    useDeviceManagerCheckDeviceTemplates: () => ({ data: undefined }),
    useDeviceManagerRenderDeviceTemplates: () => ({ data: undefined }),
    useOsdManagerUpsertTemplate: () => ({
      mutateAsync: mockUpsertTemplate,
      isPending: false,
      error: null,
    }),
    useOsdManagerDeleteTemplate: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
      error: null,
    }),
    useOsdManagerCopyDeviceConfiguration: () => ({
      mutateAsync: mockCopyConfiguration,
      isPending: false,
      error: null,
      reset: vi.fn(),
    }),
  }
})

import OsdManagerPage from '../page'

const pageProps = {
  trpc: {} as never,
  theme: { isDark: false },
  navigate: vi.fn(),
}

// jsdom does not implement <dialog>.showModal()/close(); stub them so dialogs
// open/close without throwing (mirrors ui-library's own dialog.test.tsx).
beforeEach(() => {
  // useUrlQueryParam reads window.location — clear leftovers from prior tests.
  window.history.replaceState(null, '', window.location.pathname)
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true
    }
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false
    }
  }
  mockSetSlotBinding.mockClear()
  mockClearSlotBinding.mockClear()
  mockSetVirtualLayer.mockClear()
  mockRemoveVirtualLayer.mockClear()
  mockPreviewSlot.mockClear()
  mockRenderDevice.mockClear()
  mockPreviewTemplate.mockClear()
  mockUpsertTemplate.mockClear()
  mockCopyConfiguration.mockClear()
  mockConfirm.mockReset()
  mockConfirm.mockResolvedValue(true)
  LOADING_DEVICES.clear()
  refetchSpies.clear()
})

function camerasRoot() {
  return screen.getByTestId('osd-cameras')
}

/** Default Capability filter is OSD-capable only — clear it to see Unsupported rows. */
async function revealAllCameras() {
  await waitFor(() =>
    expect(within(camerasRoot()).queryByRole('button', { name: 'Clear filters' })).toBeTruthy(),
  )
  fireEvent.click(within(camerasRoot()).getByRole('button', { name: 'Clear filters' }))
}

/** The dialog opens on General: a slot's editor appears once its tab is chosen. */
async function openTab(name: string) {
  const tab = await waitFor(() => screen.getByRole('tab', { name }))
  fireEvent.click(tab)
}

async function openCameraEditor(name: string) {
  fireEvent.click(within(camerasRoot()).getByRole('button', { name: `Edit ${name}` }))
  await waitFor(() => expect(screen.getByTestId('osd-camera-editor')).toBeTruthy())
}

describe('OsdManagerPage — table of cameras', () => {
  it('renders one row per camera, excluding non-cameras', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await revealAllCameras()
    const root = camerasRoot()
    expect(within(root).getByText('Front Door')).toBeTruthy()
    expect(within(root).getByText('Back Yard')).toBeTruthy()
    expect(within(root).getByText('Side Camera')).toBeTruthy()
    expect(within(root).queryByText('Not a camera')).toBeNull()
  })

  it('never shows a raw OSD slot id in a collapsed row', () => {
    render(<OsdManagerPage {...pageProps} />)
    expect(within(camerasRoot()).queryByText('text-1')).toBeNull()
    expect(within(camerasRoot()).queryByText('time-1')).toBeNull()
  })

  it('labels camera-level status as enabled, disabled, or unsupported', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await revealAllCameras()
    const root = camerasRoot()
    const frontRow = within(root).getByText('Front Door').closest('tr')
    const backRow = within(root).getByText('Back Yard').closest('tr')
    const sideRow = within(root).getByText('Side Camera').closest('tr')
    expect(within(frontRow!).getByText('Enabled')).toBeTruthy()
    expect(within(backRow!).getByText('Disabled')).toBeTruthy()
    expect(within(sideRow!).getByText('Unsupported')).toBeTruthy()
  })

  it('shows a resolved source chip, never a raw source id, for an active binding', () => {
    render(<OsdManagerPage {...pageProps} />)
    const frontRow = within(camerasRoot()).getByText('Front Door').closest('tr')
    expect(within(frontRow!).getByText(/Static text/)).toBeTruthy()
  })

  it('shows "no active sources" for an OSD-capable camera with nothing bound', () => {
    render(<OsdManagerPage {...pageProps} />)
    const backRow = within(camerasRoot()).getByText('Back Yard').closest('tr')
    expect(within(backRow!).getByText('No active sources')).toBeTruthy()
  })
})

describe('OsdManagerPage — camera editor modal', () => {
  it('opens a dialog with the camera section editor', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openTab('text-1')
    await waitFor(() =>
      expect(screen.getAllByTestId('osd-camera-section').length).toBeGreaterThan(0),
    )
    expect(screen.queryByTestId('osd-slot-tabs')).toBeNull()
    expect(screen.getAllByTestId('osd-slot-current-value').length).toBeGreaterThan(0)
  })

  it('only one camera editor is open at a time', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openTab('text-1')
    await waitFor(() =>
      expect(screen.getAllByTestId('osd-camera-section').length).toBeGreaterThan(0),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Edit Back Yard' }))
    await waitFor(() => {
      const dialog = screen.getByTestId('osd-camera-editor')
      expect(within(dialog).getByText('Back Yard')).toBeTruthy()
    })
    await openTab('text-1')
    expect(screen.getAllByTestId('osd-camera-section').length).toBeGreaterThan(0)
  })

  it('closing the dialog hides the editor again', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openTab('text-1')
    await waitFor(() =>
      expect(screen.getAllByTestId('osd-camera-section').length).toBeGreaterThan(0),
    )

    fireEvent.click(
      within(screen.getByTestId('osd-camera-editor')).getByRole('button', {
        name: 'Close',
      }),
    )
    await waitFor(() => expect(screen.queryAllByTestId('osd-camera-section')).toHaveLength(0))
  })

  it('an unsupported camera opens to a plain explanatory message, with no editor', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await revealAllCameras()
    await openCameraEditor('Side Camera')
    const dialog = await waitFor(() => screen.getByTestId('osd-camera-editor'))
    await waitFor(() =>
      expect(
        within(dialog).getByText('This camera does not expose writable text-overlay slots.'),
      ).toBeTruthy(),
    )
    expect(within(dialog).queryByTestId('osd-camera-section')).toBeNull()
    // General is there even without onboard OSD; with no layers there is nothing to save.
    expect(within(dialog).getByRole('tab', { name: 'General' })).toBeTruthy()
    expect(within(dialog).getByTestId('osd-general')).toBeTruthy()
    expect(within(dialog).queryByTestId('osd-camera-save')).toBeNull()
  })
})

describe('OsdManagerPage — slot editing inside the modal', () => {
  it('shows General first and open, then one tab per slot and per virtual layer, and saves only the slot that changed', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await waitFor(() => expect(screen.getByRole('tab', { name: 'text-1' })).toBeTruthy())
    expect(
      within(screen.getByTestId('osd-camera-layers'))
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['General', 'text-1', 'text-2', 'time-1', 'Top left'])
    expect(screen.getByRole('tab', { name: 'General' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('osd-general')).toBeTruthy()
    expect(screen.queryByTestId('osd-layer-text-1')).toBeNull()
    await openTab('text-1')
    await waitFor(() => expect(screen.getByTestId('osd-layer-text-1')).toBeTruthy())
    expect(screen.queryByTestId('osd-layer-text-2')).toBeNull()
    expect(screen.queryByTestId('osd-layer-time-1')).toBeNull()
    expect(screen.queryByTestId('osd-slot-content-tabs')).toBeNull()
    expect(screen.queryByTestId('osd-slot-tabs')).toBeNull()

    const layer = within(screen.getByTestId('osd-layer-text-1'))
    expect(selectOptionLabels(layer.getByLabelText('Source'))).toEqual(
      expect.arrayContaining(['None', 'Named template', 'Customize']),
    )
    expect((layer.getByLabelText('Source') as HTMLSelectElement).value).toBe('value')
    const textInput = layer.getByTestId('osd-value-text-1-input') as HTMLTextAreaElement
    expect(textInput.value).toBe('MARKED-VALUE')
    expect(layer.getByTestId('osd-slot-current-value')).toBeTruthy()

    fireEvent.change(textInput, { target: { value: 'Hello operator' } })
    fireEvent.click(screen.getByTestId('osd-camera-save'))

    await waitFor(() => expect(mockSetSlotBinding).toHaveBeenCalled())
    expect(mockSetSlotBinding.mock.calls).toHaveLength(1)
    const call = mockSetSlotBinding.mock.calls[0]?.[0]
    expect(call!.deviceId).toBe(1)
    expect(call!.slotId).toBe('text-1')
    expect(call!.binding.source).toEqual({
      kind: 'static',
      text: 'Hello operator',
    })
    await waitFor(() => expect(screen.queryByTestId('osd-layer-text-1')).toBeNull())
  })

  it('editing the second layer saves only that layer, and a read-only layer is shown as read-only', async () => {
    mockSetSlotBinding.mockClear()
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openTab('text-1')
    await waitFor(() => expect(screen.getByTestId('osd-layer-text-1')).toBeTruthy())

    fireEvent.click(screen.getByRole('tab', { name: 'time-1' }))
    const readOnly = within(screen.getByTestId('osd-layer-time-1'))
    expect(readOnly.getByTestId('osd-slot-readonly')).toBeTruthy()
    expect(readOnly.getByText('read-only')).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'text-2' }))
    const layer = within(screen.getByTestId('osd-layer-text-2'))
    fireEvent.click(layer.getByLabelText('Source'))
    fireEvent.click(await screen.findByRole('option', { name: 'Customize' }))
    fireEvent.change(layer.getByTestId('osd-value-text-2-input'), {
      target: { value: 'Second layer' },
    })
    fireEvent.click(screen.getByTestId('osd-camera-save'))

    await waitFor(() => expect(mockSetSlotBinding).toHaveBeenCalled())
    expect(mockSetSlotBinding.mock.calls).toHaveLength(1)
    const call = mockSetSlotBinding.mock.calls[0]?.[0]
    expect(call!.slotId).toBe('text-2')
    expect(call!.binding.source).toEqual({
      kind: 'static',
      text: 'Second layer',
    })
  })

  it('keeps the draft of a layer while another tab is open, and saves both', async () => {
    mockSetSlotBinding.mockClear()
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openTab('text-1')
    await waitFor(() => expect(screen.getByTestId('osd-layer-text-1')).toBeTruthy())
    fireEvent.change(screen.getByTestId('osd-value-text-1-input'), {
      target: { value: 'First edited' },
    })

    fireEvent.click(screen.getByRole('tab', { name: 'text-2' }))
    fireEvent.click(within(screen.getByTestId('osd-layer-text-2')).getByLabelText('Source'))
    fireEvent.click(await screen.findByRole('option', { name: 'Customize' }))
    fireEvent.change(screen.getByTestId('osd-value-text-2-input'), {
      target: { value: 'Second edited' },
    })

    fireEvent.click(screen.getByRole('tab', { name: 'text-1' }))
    expect((screen.getByTestId('osd-value-text-1-input') as HTMLTextAreaElement).value).toBe(
      'First edited',
    )
    fireEvent.click(screen.getByTestId('osd-camera-save'))

    await waitFor(() => expect(mockSetSlotBinding.mock.calls).toHaveLength(2))
    expect(mockSetSlotBinding.mock.calls.map((c) => c[0]?.slotId)).toEqual(['text-1', 'text-2'])
  })
})

describe('OsdManagerPage — Duplicate into… (table row)', () => {
  function openDuplicateFromRow(name: string) {
    const row = within(camerasRoot()).getByText(name).closest('tr')
    fireEvent.click(within(row!).getByText('Duplicate into…'))
  }

  it('offers every other OSD-capable camera as a destination, excluding the source itself', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await waitFor(() => expect(within(camerasRoot()).getByText('Front Door')).toBeTruthy())
    openDuplicateFromRow('Front Door')
    const optionLabels = selectOptionLabels(screen.getByLabelText('Destination camera'))
    expect(optionLabels).toContain('Back Yard')
    expect(optionLabels).not.toContain('Front Door')
    expect(optionLabels).not.toContain('Side Camera') // not OSD-capable
  })

  it('copies the source camera into the chosen destination and refreshes it', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await waitFor(() => expect(within(camerasRoot()).getByText('Front Door')).toBeTruthy())
    openDuplicateFromRow('Front Door')
    selectOption(screen.getByLabelText('Destination camera'), '2')
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))

    await waitFor(() =>
      expect(mockCopyConfiguration).toHaveBeenCalledWith({
        sourceDeviceId: 1,
        targetDeviceId: 2,
      }),
    )
    expect(await screen.findByText('1 slot copied into Back Yard')).toBeTruthy()
    expect(refetchFor(2)).toHaveBeenCalled()
  })

  it('prevents confirming before a destination is chosen', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await waitFor(() => expect(within(camerasRoot()).getByText('Front Door')).toBeTruthy())
    openDuplicateFromRow('Front Door')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Duplicate' }).disabled).toBe(true)
    expect(mockCopyConfiguration).not.toHaveBeenCalled()
  })

  it('surfaces a copy error through the existing error pattern', async () => {
    mockCopyConfiguration.mockRejectedValueOnce(new Error('camera offline'))
    render(<OsdManagerPage {...pageProps} />)
    await waitFor(() => expect(within(camerasRoot()).getByText('Front Door')).toBeTruthy())
    openDuplicateFromRow('Front Door')
    selectOption(screen.getByLabelText('Destination camera'), '2')
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.getByRole('alert').textContent).toContain('camera offline')
  })
})

describe('OsdManagerPage — template editor', () => {
  it('edits a named template with the shared field and saves the text', async () => {
    window.history.replaceState(null, '', `${window.location.pathname}?tab=templates`)
    render(<OsdManagerPage {...pageProps} />)
    fireEvent.click(await screen.findByTestId('osd-template-new'))
    await waitFor(() => expect(screen.getByTestId('osd-template-editor')).toBeTruthy())

    const input = screen.getByTestId('osd-tpl-text-input')
    fireEvent.change(input, { target: { value: '{{ camera.lastPerson }}' } })
    expect((input as HTMLTextAreaElement).value).toContain('{{ camera.lastPerson }}')

    fireEvent.click(screen.getByRole('button', { name: 'Save template' }))
    await waitFor(() => expect(mockUpsertTemplate).toHaveBeenCalledTimes(1))
    const sent = mockUpsertTemplate.mock.calls[0]?.[0]
    expect(sent.template.text).toContain('{{ camera.lastPerson }}')
    expect(sent.template).not.toHaveProperty('bindings')
    expect(sent.template).not.toHaveProperty('parser')
  })
})

describe('OsdManagerPage — virtual layers', () => {
  async function openPositions() {
    const general = await waitFor(() => screen.getByTestId('osd-general'))
    fireEvent.click(within(general).getByRole('button', { name: /^Positions/ }))
  }

  it('gives each layer its own tab, named after its position, and no section below the tabs', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openTab('Top left')
    const layer = within(await waitFor(() => screen.getByTestId('osd-virtual-layer-vl-1')))
    expect((layer.getByTestId('osd-virtual-value-vl-1-input') as HTMLTextAreaElement).value).toBe(
      'VIRTUAL-TEXT',
    )
    expect(layer.queryByText(/characters/i)).toBeNull()
    expect(layer.queryByRole('radiogroup')).toBeNull()
    // The editor lives inside the open tab's panel, and nowhere else.
    expect(within(screen.getByRole('tabpanel')).getByTestId('osd-virtual-layer-vl-1')).toBeTruthy()
    expect(screen.getAllByTestId(/^osd-virtual-layer-/)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Add layer' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove layer' })).toBeNull()
    // On General (or any other tab) no virtual-layer editor is rendered.
    await openTab('General')
    expect(screen.queryAllByTestId(/^osd-virtual-layer-/)).toHaveLength(0)
    await openTab('text-1')
    expect(screen.queryAllByTestId(/^osd-virtual-layer-/)).toHaveLength(0)
  })

  it('asks before unticking a configured layer, and keeps it when the operator declines', async () => {
    mockConfirm.mockResolvedValue(false)
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openPositions()
    fireEvent.click(await screen.findByRole('option', { name: 'Top left' }))
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1))
    expect(mockConfirm.mock.calls[0]?.[0].title).toBe('Remove the Top left layer?')
    expect(screen.getByRole('tab', { name: 'Top left' })).toBeTruthy()
    expect((screen.getByTestId('osd-camera-save') as HTMLButtonElement).disabled).toBe(true)
  })

  it('says how many layers go when the position holds a stored duplicate', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await revealAllCameras()
    await openCameraEditor('Back Yard')
    await openPositions()
    fireEvent.click(await screen.findByRole('option', { name: 'Top left' }))
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1))
    expect(mockConfirm.mock.calls[0]?.[0].title).toBe('Remove 2 layers?')
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Top left' })).toBeNull())
    expect(screen.queryByRole('tab', { name: 'Top left (2)' })).toBeNull()
  })

  it('does not ask before unticking a layer that was just added and never edited', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openPositions()
    fireEvent.click(await screen.findByRole('option', { name: 'Bottom right' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Bottom right' })).toBeTruthy())
    fireEvent.click(await screen.findByRole('option', { name: 'Bottom right' }))
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Bottom right' })).toBeNull())
    expect(mockConfirm).not.toHaveBeenCalled()
  })

  it('shows a loading row while the slots load, with General already there', async () => {
    LOADING_DEVICES.add(1)
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    const dialog = screen.getByTestId('osd-camera-editor')
    expect(within(dialog).getByText('Loading overlay slots…')).toBeTruthy()
    expect(within(dialog).getByRole('tab', { name: 'General' })).toBeTruthy()
    expect(within(dialog).queryByRole('tab', { name: 'text-1' })).toBeNull()
  })

  it('General marks the held positions ticked', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openPositions()
    expect(
      within(await screen.findByRole('listbox'))
        .getAllByRole('option')
        .map((o) => `${o.textContent}:${o.getAttribute('aria-selected')}`),
    ).toEqual([
      'Top left:true',
      'Top center:false',
      'Top right:false',
      'Middle left:false',
      'Middle center:false',
      'Middle right:false',
      'Bottom left:false',
      'Bottom center:false',
      'Bottom right:false',
    ])
  })

  it('ticking a position adds a tab, saves the new layer there, and not setSlotBinding', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openPositions()
    fireEvent.click(await screen.findByRole('option', { name: 'Bottom right' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Bottom right' })).toBeTruthy())
    fireEvent.click(screen.getByTestId('osd-camera-save'))

    await waitFor(() => expect(mockSetVirtualLayer).toHaveBeenCalledTimes(1))
    expect(mockSetVirtualLayer.mock.calls[0]?.[0]).toMatchObject({
      deviceId: 1,
      layer: { id: 'vl-2', enabled: true, position: 'bottom-right' },
    })
    expect(mockRemoveVirtualLayer).not.toHaveBeenCalled()
    expect(mockSetSlotBinding).not.toHaveBeenCalled()
  })

  it('unticking a position drops its tab and removes the layer on Save', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openPositions()
    fireEvent.click(await screen.findByRole('option', { name: 'Top left' }))
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Top left' })).toBeNull())
    fireEvent.click(screen.getByTestId('osd-camera-save'))

    await waitFor(() =>
      expect(mockRemoveVirtualLayer).toHaveBeenCalledWith({ deviceId: 1, id: 'vl-1' }),
    )
    expect(mockSetVirtualLayer).not.toHaveBeenCalled()
  })

  it('keeps the schedule and conditions of a layer when only its text is edited in its tab', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await openCameraEditor('Front Door')
    await openTab('Top left')
    const layer = within(await waitFor(() => screen.getByTestId('osd-virtual-layer-vl-1')))
    fireEvent.change(layer.getByTestId('osd-virtual-value-vl-1-input'), {
      target: { value: 'EDITED' },
    })
    fireEvent.click(screen.getByTestId('osd-camera-save'))

    await waitFor(() => expect(mockSetVirtualLayer).toHaveBeenCalledTimes(1))
    const saved = mockSetVirtualLayer.mock.calls[0]?.[0].layer
    const original = VIRTUAL_LAYERS_BY_DEVICE[1]?.[0] as {
      schedule: unknown
      conditions: unknown
    }
    expect(saved.position).toBe('top-left')
    expect(saved.source).toEqual({ kind: 'static', text: 'EDITED' })
    expect(saved.schedule).toEqual(original.schedule)
    expect(saved.conditions).toEqual(original.conditions)
    expect(mockRemoveVirtualLayer).not.toHaveBeenCalled()
  })

  it('shows a stored duplicate position as its own tab, ticked once, and drops nothing', async () => {
    render(<OsdManagerPage {...pageProps} />)
    await revealAllCameras()
    await openCameraEditor('Back Yard')
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Top left' })).toBeTruthy())
    expect(screen.getByRole('tab', { name: 'Top left (2)' })).toBeTruthy()
    await openTab('Top left (2)')
    expect((screen.getByTestId('osd-virtual-value-dup-2-input') as HTMLTextAreaElement).value).toBe(
      'DUP-TWO',
    )
    await openTab('General')
    await openPositions()
    const options = within(await screen.findByRole('listbox')).getAllByRole('option')
    expect(options.filter((o) => o.getAttribute('aria-selected') === 'true')).toHaveLength(1)
    expect((screen.getByTestId('osd-camera-save') as HTMLButtonElement).disabled).toBe(true)
  })
})
