import { type RemoteEditorConfig, EMPTY_REMOTE_EDITOR_CONFIG } from '../remote-editor-config'
import { selectOption } from '@dominevo/ui-library/testing'
import { type DeviceInfo, DeviceType } from '@dominevo/types'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import i18n from '../../../i18n'
import { clearFrameworkStore, installFrameworkCatalog } from '@dominevo/types'

const TV = 901
const BOARD = 902

const onKeep = vi.fn((_config: RemoteEditorConfig): string | null => null)
const updateTemplate = vi.fn(async (_input: { id: string; name: string; payload: unknown }) => ({
  status: 'saved' as const,
}))
const irSend = vi.fn(async (_input: unknown) => ({}))
const sendCommand = vi.fn(async () => ({ status: 'sent' as const, sends: 1 }))
let describeAnswered = true
let storedConfig: RemoteEditorConfig = EMPTY_REMOTE_EDITOR_CONFIG
let savedCommands: readonly string[] = []
const library: { sources: unknown; read: unknown; search: unknown } = {
  sources: [],
  read: undefined,
  search: undefined,
}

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

let phone = false
const learnCode = vi.fn(async (_input: unknown) => ({
  native: null,
  timings: [900, -900],
  carrierHz: 36000,
}))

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
      data: !describeAnswered
        ? undefined
        : {
            roles: [
              ...['power', 'mute', 'volume_up'].map((role) => ({
                role,
                resolution: savedCommands.includes(role)
                  ? ('override' as const)
                  : role === 'volume_up'
                    ? ('native' as const)
                    : ('absent' as const),
                label: role,
              })),
            ],
            power: 'none' as const,
            sources: [],
          },
      status: 'success',
      refetch: vi.fn(),
    }),
    useRemoteSendCommand: () => ({ mutateAsync: sendCommand }),
    useTemplateList: () => ({ data: [TEMPLATE] }),
    useTemplateUpdate: () => ({
      mutateAsync: updateTemplate,
      isPending: false,
    }),
    useTemplateCreate: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerListDeviceIdsByCaps: () => ({ data: [BOARD] }),
    // the IR library reads (suggestion, file in use, ways); the library flow itself is the last describe
    useIrLibraryDescribe: () => ({
      data: library.sources,
      status: 'success',
      refetch: vi.fn(),
    }),
    useIrLibraryReadFile: () => ({
      data: library.read,
      status: 'success',
      refetch: vi.fn(),
    }),
    useIrLibrarySearch: () => ({
      data: library.search,
      status: 'success',
      refetch: vi.fn(),
    }),
    useIrLibraryCoverage: () => ({ data: undefined, status: 'pending' }),
    useIrTransmitterGetInfo: () => ({ data: { learn: true } }),
    useIrTransmitterLearn: () => ({ mutateAsync: learnCode, isPending: false }),
    useIsPhone: () => phone,
    useIrTransmitterSend: () => ({ mutateAsync: irSend, isPending: false }),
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

// The command picker has its own specs; here it only hands back a finished action.
vi.mock('../../../pages/build/flow/CommandStep', () => ({
  CommandStep: ({ onChange }: { onChange: (step: unknown) => void }) => (
    <button
      type="button"
      data-testid="pick-command"
      onClick={() =>
        onChange({
          kind: 'command',
          target: { kind: 'devices', ids: [TV] },
          actionId: 'switch.on',
        })
      }
    >
      pick
    </button>
  ),
}))

import { CommandsDialog } from '../CommandsDialog'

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

const TRAIN = '[9000,-4500,560,-560,560,-1690]'
const TRAIN_OFF = '[9000,-4500,560,-1690,560,-560]'
const SMARTIR = JSON.stringify({
  manufacturer: 'Acme',
  supportedModels: ['TV-1'],
  supportedController: 'Broadlink',
  commandsEncoding: 'Raw',
  delay: 0.4,
  commands: { on: TRAIN, off: TRAIN_OFF, volumeUp: TRAIN },
})

/** Select a role chip (a = power, b = mute). */
const pick = (id: string): void => {
  fireEvent.click(screen.getByTestId(`role-${id}`))
}

function renderDialog(device: DeviceInfo = DEVICE): void {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <CommandsDialog device={device} open onKeep={onKeep} onClose={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  onKeep.mockClear()
  updateTemplate.mockClear()
  sendCommand.mockClear()
  irSend.mockClear()
  storedConfig = { ...EMPTY_REMOTE_EDITOR_CONFIG, layoutTemplateId: 'tpl-tv' }
  savedCommands = []
  describeAnswered = true
  phone = false
  learnCode.mockClear()
})

describe('CommandsDialog', () => {
  it('lists every role, the unresolved ones included, each with its status', () => {
    storedConfig = {
      ...storedConfig,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOn',
          },
        },
      },
    }
    savedCommands = ['power']
    renderDialog()
    expect(screen.getByTestId('role-power').textContent).toMatch(/Bound/)
    expect(screen.getByTestId('role-mute').textContent).toMatch(/Not available/)
    expect(screen.getByTestId('role-volume_up').textContent).toMatch(/Native/)
  })

  it('filters by status and by search, and says so when nothing matches', () => {
    savedCommands = ['power']
    renderDialog()
    fireEvent.click(screen.getByRole('radio', { name: /^Not available/ }))
    expect(screen.queryByTestId('role-power')).toBeNull()
    expect(screen.getByTestId('role-mute')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /^All/ }))
    fireEvent.change(screen.getByTestId('commands-search'), {
      target: { value: 'zzzz' },
    })
    expect(screen.queryByTestId('role-mute')).toBeNull()
    fireEvent.click(screen.getByText('Clear search'))
    expect(screen.getByTestId('role-mute')).toBeTruthy()
  })

  it('shows a native role as native until Override opens the ways to bind it', () => {
    renderDialog()
    pick('volume_up')
    expect(screen.getByTestId('native-volume_up')).toBeTruthy()
    expect(screen.queryByTestId('way-other')).toBeNull()
    fireEvent.click(screen.getByTestId('override-volume_up'))
    expect(screen.getByTestId('way-other')).toBeTruthy()
  })

  it('shows the unanswered state, never an empty list, and cannot Keep until described', () => {
    describeAnswered = false
    renderDialog()
    expect(screen.getByRole('status')).toBeTruthy()
    expect(screen.queryByTestId('commands-roles')).toBeNull()
    expect((screen.getByTestId('remote-save') as HTMLButtonElement).disabled).toBe(true)
  })

  it('names a role the server does not describe readably, not by its raw id', () => {
    storedConfig = {
      ...storedConfig,
      bindings: {
        zoom_in: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOn',
          },
        },
      },
    }
    renderDialog()
    expect(screen.getByTestId('role-zoom_in').textContent).toMatch(/Zoom in/)
  })

  it('shows the power style only above the Power keys, and keeps it in the draft', () => {
    renderDialog()
    pick('mute')
    expect(screen.queryByTestId('commands-power')).toBeNull()
    pick('power')
    fireEvent.click(within(screen.getByTestId('commands-power')).getByText('One toggle key'))
    fireEvent.click(screen.getByTestId('remote-save'))
    expect(onKeep.mock.calls[0]?.[0]?.power).toBe('toggle')
  })

  it('names the roles in the operator language, from the shared vocabulary', async () => {
    installFrameworkCatalog('vocab', 'it', {
      'remoteRole.volume_up': 'Volume su',
      'remoteRole.mute': 'Muto',
    })
    await i18n.changeLanguage('it')
    try {
      renderDialog()
      expect(screen.getByTestId('role-volume_up').textContent).toMatch(/Volume su/)
      expect(screen.getByTestId('role-mute').textContent).toMatch(/Muto/)
    } finally {
      await i18n.changeLanguage('en')
      clearFrameworkStore()
    }
  })

  it('offers Learn in sequence for the unresolved keys, once a transmitter is picked', () => {
    storedConfig = { ...storedConfig, defaultTransmitterId: null }
    const { unmount } = render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <CommandsDialog device={DEVICE} open onKeep={onKeep} onClose={vi.fn()} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    expect((screen.getByTestId('commands-learn-sequence') as HTMLButtonElement).disabled).toBe(true)
    unmount()
    storedConfig = { ...storedConfig, defaultTransmitterId: BOARD }
    renderDialog()
    const button = screen.getByTestId('commands-learn-sequence') as HTMLButtonElement
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    expect(screen.getByTestId('learn-sequence')).toBeTruthy()
    fireEvent.click(screen.getByTestId('sequence-back'))
    expect(screen.getByTestId('commands-roles')).toBeTruthy()
  })

  it('walks the keys that were missing when the sequence opened, though each bind changes the list', async () => {
    storedConfig = { ...storedConfig, defaultTransmitterId: BOARD }
    renderDialog()
    fireEvent.click(screen.getByTestId('commands-learn-sequence'))
    expect(screen.getByText('Key 1 of 2')).toBeTruthy()
    fireEvent.click(screen.getByTestId('sequence-learn'))
    await waitFor(() => expect(screen.getByText('Key 2 of 2')).toBeTruthy())
    expect(screen.getByTestId('learn-sequence').textContent).toMatch(/press Mute/)
    fireEvent.click(screen.getByTestId('sequence-learn'))
    await waitFor(() => expect(screen.getByTestId('sequence-finish')).toBeTruthy())
    expect(screen.getAllByText(/2 keys learned/).length).toBeGreaterThan(0)
    expect(learnCode).toHaveBeenCalledTimes(2)
  })

  it('on a phone the selected role opens a sheet that Escape closes, and it stays shut after the library', () => {
    phone = true
    storedConfig = { ...storedConfig, defaultTransmitterId: BOARD }
    renderDialog()
    pick('mute')
    expect(screen.getAllByRole('dialog').length).toBe(2)
    // Escape on a native dialog ends in its close event.
    fireEvent(screen.getAllByRole('dialog')[1] as HTMLElement, new Event('close'))
    expect(screen.getAllByRole('dialog').length).toBe(1)
    pick('mute')
    fireEvent.click(screen.getByTestId('way-library'))
    fireEvent.click(screen.getByTestId('library-back'))
    expect(screen.getAllByRole('dialog').length).toBe(1)
  })

  it('keeps a binding made with the command picker in the draft, writing nothing', async () => {
    renderDialog()
    pick('power')
    fireEvent.click(screen.getByTestId('way-other'))
    fireEvent.click(screen.getByTestId('pick-command'))
    fireEvent.click(screen.getByTestId('remote-save'))
    expect(onKeep).toHaveBeenCalledTimes(1)
    const sent = onKeep.mock.calls[0]?.[0]
    expect(sent?.layoutTemplateId).toBe('tpl-tv')
    expect(sent?.bindings['power']?.action).toEqual({
      kind: 'cap',
      deviceId: TV,
      cap: 'switch',
      method: 'setState',
      args: { on: true },
    })
  })

  it('blocks Save while a binding is unfinished', () => {
    renderDialog()
    pick('mute')
    fireEvent.click(screen.getByTestId('way-other'))
    expect(screen.getByTestId('remote-incomplete')).toBeTruthy()
    expect((screen.getByTestId('remote-save') as HTMLButtonElement).disabled).toBe(true)
  })

  it('refuses a SmartIR import until a default transmitter is picked', () => {
    renderDialog()
    fireEvent.change(screen.getByTestId('smartir-text'), {
      target: { value: SMARTIR },
    })
    fireEvent.click(screen.getByTestId('smartir-read'))
    expect(screen.getByTestId('smartir-refused').textContent).toMatch(/default transmitter/i)
  })

  it('imports a SmartIR file through the default transmitter and saves only the bindings', async () => {
    renderDialog()
    selectOption(screen.getByTestId('remote-transmitter'), String(BOARD))
    fireEvent.change(screen.getByTestId('smartir-text'), {
      target: { value: SMARTIR },
    })
    fireEvent.click(screen.getByTestId('smartir-read'))
    expect(screen.getByTestId('smartir-summary').textContent).toMatch(/fills 3 commands/)
    fireEvent.click(screen.getByTestId('smartir-apply'))
    pick('volume_up')
    expect(screen.getByTestId('transmitter-volume_up')).toBeTruthy()
    fireEvent.click(screen.getByTestId('remote-save'))
    expect(onKeep).toHaveBeenCalledTimes(1)
    const config = onKeep.mock.calls[0]?.[0]
    expect(config?.defaultTransmitterId).toBe(BOARD)
    expect(Object.keys(config?.bindings ?? {}).toSorted()).toEqual(
      ['power_off', 'power_on', 'volume_up'].toSorted(),
    )
    for (const binding of Object.values(config?.bindings ?? {})) {
      expect(binding.action).toMatchObject({
        cap: 'ir-transmitter',
        method: 'send',
        deviceId: BOARD,
      })
    }
    // The file itself is nowhere in what is sent.
    expect(JSON.stringify(config)).not.toContain('Acme')
  })

  it('offers Test only for a role the device has saved, and shows the outcome', async () => {
    storedConfig = {
      ...storedConfig,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOn',
          },
        },
        mute: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOff',
          },
        },
      },
    }
    savedCommands = ['power']
    renderDialog()
    pick('mute')
    expect((screen.getByTestId('test-mute') as HTMLButtonElement).disabled).toBe(true)
    pick('power')
    fireEvent.click(screen.getByTestId('test-power'))
    await waitFor(() => expect(screen.getByTestId('result-power').textContent).toMatch(/Sent/))
    expect(sendCommand).toHaveBeenCalledWith({
      deviceId: TV,
      role: 'power',
      repeat: 1,
    })
  })

  it('names an infrared target by device and parent board, with a summary of the code', () => {
    storedConfig = {
      ...storedConfig,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: BOARD,
            cap: 'ir-transmitter',
            method: 'send',
            args: { timings: [9000, -4500, 560, -560, 560, -1690] },
          },
        },
      },
    }
    renderDialog()
    pick('power')
    const select = screen.getByTestId('transmitter-power') as HTMLButtonElement
    expect(select.textContent).toContain('send_raw_command · Kitchen board')
    expect(screen.getByTestId('summary-power').textContent).toBe(
      'Sends an infrared code of 6 pulses through send_raw_command · Kitchen board.',
    )
    // The code itself is on screen the moment the button is selected (planning#464).
    expect(screen.getByTestId('code-power').textContent).toBe('9000, -4500, 560, -560, 560, -1690')
    expect(screen.getByTestId('binding-panel').textContent).toContain(
      'Raw timings in µs · 6 pulses',
    )
  })

  it('a capability binding shows the call it makes as its code', () => {
    storedConfig = {
      ...storedConfig,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOn',
          },
        },
      },
    }
    renderDialog()
    pick('power')
    expect(screen.getByTestId('code-power').textContent).toBe('switch.turnOn()')
  })

  it('selecting a button shows its binding and sends nothing until Test is clicked', async () => {
    storedConfig = {
      ...storedConfig,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOn',
          },
        },
      },
    }
    savedCommands = ['power']
    renderDialog()
    expect(screen.queryByTestId('binding-panel')).toBeNull()
    expect(screen.getByTestId('binding-hint')).toBeTruthy()
    pick('power')
    const panel = screen.getByTestId('binding-panel')
    expect(panel.textContent).toContain('Calls switch.turnOn on Living room TV.')
    expect(sendCommand).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('test-power'))
    await waitFor(() => expect(screen.getByTestId('result-power').textContent).toMatch(/Sent/))
    expect(sendCommand).toHaveBeenCalledTimes(1)
    expect(sendCommand).toHaveBeenCalledWith({
      deviceId: TV,
      role: 'power',
      repeat: 1,
    })
  })

  it("renders only the selected button's action, never the whole list", () => {
    storedConfig = {
      ...storedConfig,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOn',
          },
        },
        mute: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOff',
          },
        },
      },
    }
    renderDialog()
    expect(screen.queryByTestId('summary-power')).toBeNull()
    expect(screen.queryByTestId('summary-mute')).toBeNull()
    pick('power')
    expect(screen.getAllByTestId('binding-panel')).toHaveLength(1)
    expect(screen.getByTestId('summary-power')).toBeTruthy()
    expect(screen.queryByTestId('summary-mute')).toBeNull()
    pick('mute')
    expect(screen.getAllByTestId('binding-panel')).toHaveLength(1)
    expect(screen.getByTestId('summary-mute').textContent).toContain('switch.turnOff')
    expect(screen.queryByTestId('summary-power')).toBeNull()
  })

  it('reads an unbound button as unbound', () => {
    renderDialog()
    pick('mute')
    expect(screen.getByTestId('summary-mute').textContent).toMatch(/^None/)
    expect(screen.getByTestId('way-other')).toBeTruthy()
    expect(screen.queryByTestId('test-mute')).toBeNull()
  })

  it('shows the draft configuration instead of the stored one, and Test follows what is stored', async () => {
    storedConfig = {
      ...storedConfig,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOn',
          },
        },
      },
    }
    savedCommands = ['power']
    const kept: RemoteEditorConfig = {
      ...storedConfig,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOff',
          },
        },
      },
    }
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <CommandsDialog device={DEVICE} open kept={kept} onKeep={onKeep} onClose={vi.fn()} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    pick('power')
    // The draft binds power differently from what is stored: the stored command is not the one tested.
    expect((screen.getByTestId('test-power') as HTMLButtonElement).disabled).toBe(true)
  })

  it('Test stays on for a binding the draft leaves as stored', () => {
    storedConfig = {
      ...storedConfig,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: TV,
            cap: 'switch',
            method: 'turnOn',
          },
        },
      },
    }
    savedCommands = ['power']
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <CommandsDialog
            device={DEVICE}
            open
            kept={storedConfig}
            onKeep={onKeep}
            onClose={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    pick('power')
    expect((screen.getByTestId('test-power') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a refused Keep leaves the modal open and shows why', () => {
    onKeep.mockReturnValueOnce('Nothing was kept.')
    const onClose = vi.fn()
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <CommandsDialog device={DEVICE} open onKeep={onKeep} onClose={onClose} />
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
          <CommandsDialog device={DEVICE} open onKeep={onKeep} onClose={onClose} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByTestId('remote-save'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('CommandsDialog: the IR library', () => {
  const FLIPPER_SOURCE = {
    id: 'flipper-irdb',
    label: 'Flipper-IRDB',
    format: 'flipper',
    addonId: 'core-blocks',
    status: 'ok',
    categories: [],
  }
  const code = (timings: number[]) => ({
    kind: 'raw',
    timings,
    settings: { carrierHz: 38000 },
  })

  beforeEach(() => {
    storedConfig = {
      ...EMPTY_REMOTE_EDITOR_CONFIG,
      layoutTemplateId: 'tpl-tv',
      defaultTransmitterId: BOARD,
    }
    library.sources = [FLIPPER_SOURCE]
    library.search = {
      status: 'ok',
      truncated: false,
      files: [{ fileId: 'TVs/a.ir', name: 'a.ir', path: 'TVs/a.ir', commandCount: 3 }],
    }
    library.read = {
      status: 'ok',
      name: 'a.ir',
      commands: [
        {
          name: 'Power',
          group: 'command',
          code: code([4500, -4500, 560, -560]),
        },
        {
          name: 'Mute',
          group: 'command',
          code: code([9000, -4500, 560, -1690]),
        },
        {
          name: 'Netflix',
          group: 'command',
          code: code([8000, -4000, 500, -500]),
        },
      ],
      skipped: [],
    }
  })

  const openFile = (key = 'power'): void => {
    pick(key)
    fireEvent.click(screen.getByTestId('way-library'))
    fireEvent.click(screen.getByText('a.ir'))
  }

  it('Use takes the command into the draft and Keep hands it over with the file remembered', () => {
    renderDialog()
    openFile()
    fireEvent.click(screen.getByTestId('library-use-Power'))
    // back on the remote: nothing was written, the draft holds the code
    expect(onKeep).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('remote-save'))
    const sent = onKeep.mock.calls[0]?.[0]
    expect(sent?.bindings['power']?.action.args?.['timings']).toEqual([4500, -4500, 560, -560])
    expect(sent?.irLibraryFile).toEqual({
      sourceId: 'flipper-irdb',
      fileId: 'TVs/a.ir',
    })
  })

  it('leaves irLibraryFile alone when "remember this file" is cleared', () => {
    renderDialog()
    openFile()
    fireEvent.click(screen.getByTestId('library-remember'))
    fireEvent.click(screen.getByTestId('library-use-Power'))
    fireEvent.click(screen.getByTestId('remote-save'))
    const sent = onKeep.mock.calls[0]?.[0]
    expect(sent?.bindings['power']).toBeDefined()
    expect(sent?.irLibraryFile).toBeNull()
  })

  it('Bind all keeps the keys that have a code, fills the free ones and adds a button for the rest', () => {
    const bound = {
      action: {
        kind: 'cap',
        deviceId: BOARD,
        cap: 'ir-transmitter',
        method: 'send',
        args: { timings: [1, -1] },
      },
    } as const
    storedConfig = { ...storedConfig, bindings: { power: bound } }
    renderDialog()
    openFile('mute')
    fireEvent.click(screen.getByTestId('library-bind-all'))
    fireEvent.click(screen.getByTestId('remote-save'))
    const sent = onKeep.mock.calls[0]?.[0]
    expect(sent?.bindings['power']).toEqual(bound)
    expect(sent?.bindings['mute']?.action.args?.['timings']).toEqual([9000, -4500, 560, -1690])
    expect(sent?.customButtons.map((b) => b.name)).toEqual(['Netflix'])
    expect(sent?.bindings['custom:netflix']).toBeDefined()
  })

  it('Test on a library code sends it through the transmitter and writes nothing', async () => {
    renderDialog()
    openFile()
    fireEvent.click(screen.getByTestId('library-test-Mute'))
    await waitFor(() => expect(irSend).toHaveBeenCalledTimes(1))
    expect(irSend).toHaveBeenCalledWith({
      deviceId: BOARD,
      timings: [9000, -4500, 560, -1690],
      settings: { carrierHz: 38000 },
    })
    expect(onKeep).not.toHaveBeenCalled()
  })
})
