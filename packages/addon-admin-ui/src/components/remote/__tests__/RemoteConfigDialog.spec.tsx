import { type RemoteEditorConfig, EMPTY_REMOTE_EDITOR_CONFIG } from '../remote-editor-config'
import { type DeviceInfo, DeviceType } from '@dominevo/types'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BLANK_ACTION } from '../remote-config-model'
import '../../../i18n'

const TV = 901
const BOARD = 902

const onKeep = vi.fn((_config: RemoteEditorConfig): string | null => null)
const updateTemplate = vi.fn(async (_input: { id: string; name: string; payload: unknown }) => ({
  status: 'saved' as const,
}))
let storedConfig: RemoteEditorConfig = EMPTY_REMOTE_EDITOR_CONFIG
let savedCommands: readonly string[] = []

const TEMPLATE = {
  id: 'tpl-tv',
  kind: 'remote',
  name: 'Television',
  payload: {
    columns: 2,
    rows: 1,
    buttons: [
      { id: 'a', row: 0, col: 0, rowSpan: 1, colSpan: 1, role: 'power' },
      { id: 'b', row: 0, col: 1, rowSpan: 1, colSpan: 1, role: 'mute' },
    ],
  },
}

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useRemoteGetConfig: () => ({
      data: { layoutTemplateId: storedConfig.layoutTemplateId },
      status: 'success',
      refetch: vi.fn(),
    }),
    useMediaPlayerCommandsGetCommands: () => {
      const { layoutTemplateId: _layout, bindings, ...rest } = storedConfig
      return {
        data: { ...rest, roles: bindings },
        status: 'success',
        refetch: vi.fn(),
      }
    },
    useMediaPlayerCommandsDescribe: () => ({
      data: {
        roles: savedCommands.map((role) => ({
          role,
          resolution: 'override' as const,
          label: role,
        })),
        power: 'none' as const,
        sources: [],
      },
    }),
    useTemplateList: () => ({ data: [TEMPLATE] }),
    useTemplateUpdate: () => ({
      mutateAsync: updateTemplate,
      isPending: false,
    }),
    useTemplateCreate: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerListDeviceIdsByCaps: () => ({ data: [BOARD] }),
  }
})

vi.mock('../../../pages/build/automation/automation-data', () => ({
  useAutomationDevices: () => [
    { id: TV, name: 'Living room TV', stableId: 'tv', type: 'mediaPlayer' },
    {
      id: BOARD,
      name: 'send_raw_command',
      stableId: 'ir',
      type: 'switch',
      parentName: 'Kitchen board',
    },
  ],
}))

import { RemoteConfigDialog } from '../RemoteConfigDialog'

const DEVICE: DeviceInfo = {
  id: TV,
  name: 'Living room TV',
  stableId: 'tv',
  addonId: 'test',
  type: DeviceType.MediaPlayer,
  location: null,
  disabled: false,
  parentDeviceId: null,
  online: true,
  features: [],
  isCamera: false,
  config: {},
  integrationId: 'int_test',
}

function renderDialog(device: DeviceInfo = DEVICE): void {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <RemoteConfigDialog device={device} open onKeep={onKeep} onClose={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  onKeep.mockClear()
  updateTemplate.mockClear()
  storedConfig = { ...EMPTY_REMOTE_EDITOR_CONFIG, layoutTemplateId: 'tpl-tv' }
  savedCommands = []
})

describe('RemoteConfigDialog', () => {
  it('is the layout editor only: no command, transmitter, source or import controls', () => {
    renderDialog()
    expect(screen.getByTestId('remote-templates')).toBeTruthy()
    expect(screen.getByTestId('remote-template-derived')).toBeTruthy()
    expect(screen.queryByTestId('remote-template')).toBeNull()
    expect(screen.getByTestId('remote-preview')).toBeTruthy()
    expect(screen.queryByTestId('remote-transmitter')).toBeNull()
    expect(screen.queryByTestId('smartir-text')).toBeNull()
    expect(screen.queryByTestId('binding-panel')).toBeNull()
  })

  it('ties the resolution badge to its card button', () => {
    renderDialog()
    const button = screen.getByTestId('remote-template-tpl-tv')
    const badge = document.getElementById(button.getAttribute('aria-describedby') ?? '')
    expect(badge?.textContent).toMatch(/keys? unavailable|Every key resolves/)
  })

  it('picks a layout from the cards and keeps it in the draft', () => {
    renderDialog()
    expect(screen.getByTestId('remote-template-tpl-tv').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByTestId('remote-template-derived'))
    expect(screen.getByTestId('remote-template-derived').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByTestId('remote-save'))
    expect(onKeep.mock.calls[0]?.[0]?.layoutTemplateId).toBeNull()
  })

  it('keeps only the layout choice and leaves the command fields as stored', () => {
    storedConfig = { ...storedConfig, stepDelayMs: 777 }
    renderDialog()
    fireEvent.click(screen.getByTestId('remote-save'))
    const sent = onKeep.mock.calls[0]?.[0]
    expect(sent?.layoutTemplateId).toBe('tpl-tv')
    expect(sent?.stepDelayMs).toBe(777)
  })

  it('refuses to keep a payload with an unfinished binding', () => {
    const kept: RemoteEditorConfig = {
      ...storedConfig,
      bindings: { mute: { action: BLANK_ACTION } },
    }
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <RemoteConfigDialog device={DEVICE} open kept={kept} onKeep={onKeep} onClose={vi.fn()} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    const save = screen.getByTestId('remote-save') as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(save)
    expect(onKeep).not.toHaveBeenCalled()
  })

  it('says which of the layout buttons the player cannot resolve yet', () => {
    savedCommands = []
    renderDialog()
    expect(screen.getByTestId('remote-resolution-note')).toBeTruthy()
  })

  describe('the layout editor inside the same modal', () => {
    it('swaps the body for the template editor, titled with the template, and back returns to the preview', () => {
      renderDialog()
      fireEvent.click(screen.getByTestId('remote-edit-layout'))
      expect(screen.getByText('Layout: Television')).toBeTruthy()
      expect(screen.queryByTestId('remote-preview')).toBeNull()
      expect(screen.getByTestId('template-back').textContent).toContain('Living room TV')
      // One dialog only: nothing stacked on top.
      expect(screen.getAllByRole('dialog')).toHaveLength(1)
      fireEvent.click(screen.getByTestId('template-back'))
      expect(updateTemplate).not.toHaveBeenCalled()
      expect(screen.getByTestId('remote-preview')).toBeTruthy()
    })

    it('Save writes the template and returns to the preview, handing nothing to the tab', async () => {
      renderDialog()
      fireEvent.click(screen.getByTestId('remote-edit-layout'))
      fireEvent.click(screen.getByTestId('template-save'))
      await waitFor(() => expect(screen.getByTestId('remote-preview')).toBeTruthy())
      expect(updateTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'tpl-tv', name: 'Television' }),
      )
      expect(onKeep).not.toHaveBeenCalled()
    })

    it('Cancel discards the layout edits and goes back, not closing the modal', () => {
      const onClose = vi.fn()
      render(
        <MemoryRouter>
          <QueryClientProvider client={new QueryClient()}>
            <RemoteConfigDialog device={DEVICE} open onKeep={onKeep} onClose={onClose} />
          </QueryClientProvider>
        </MemoryRouter>,
      )
      fireEvent.click(screen.getByTestId('remote-edit-layout'))
      fireEvent.click(screen.getByText('Cancel'))
      expect(updateTemplate).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      expect(screen.getByTestId('remote-preview')).toBeTruthy()
    })
  })

  it('a refused Keep leaves the modal open and shows why', () => {
    onKeep.mockReturnValueOnce('Nothing was kept.')
    const onClose = vi.fn()
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <RemoteConfigDialog device={DEVICE} open onKeep={onKeep} onClose={onClose} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByTestId('remote-save'))
    expect(screen.getByTestId('remote-keep-refusal').textContent).toBe('Nothing was kept.')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('an accepted Keep closes the modal', () => {
    const onClose = vi.fn()
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <RemoteConfigDialog device={DEVICE} open onKeep={onKeep} onClose={onClose} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByTestId('remote-save'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
