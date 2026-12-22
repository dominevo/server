/**
 * Selecting a remote button never pops the command modal on its own:
 *  - an unfinished binding shows an empty "Choose" row, and the modal opens only on click;
 *  - a stored call the vocabulary cannot name is read-only, with Change; Change opens the modal.
 */
import { EMPTY_REMOTE_EDITOR_CONFIG } from '../remote-editor-config'
import { type RemoteBinding } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import type { AutomationDevice } from '../../../pages/build/automation/automation-data'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  ItemFormDialog: (props: { readonly children: ReactNode }) => (
    <div data-testid="command-picker-dialog">{props.children}</div>
  ),
  useMissingDeviceIds: () => [],
  // the hub reads behind the suggestion, the footer and the ways (no file is remembered here)
  useIrLibraryDescribe: () => ({ data: undefined, status: 'pending' }),
  useIrLibraryReadFile: () => ({ data: undefined, status: 'pending' }),
  useIrTransmitterGetInfo: () => ({ data: { learn: false } }),
  useIrTransmitterLearn: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useIrTransmitterSend: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('../../device-do-action/ActionPicker', () => ({
  ActionPicker: () => <div />,
}))

import { CommandPanel } from '../CommandPanel'
import type { RoleStatus } from '../media-commands-model'
import { BLANK_ACTION } from '../remote-config-model'

const TV = 901
const DEVICES: readonly AutomationDevice[] = [
  { id: TV, name: 'Television', stableId: 'tv', type: 'switch' },
]

const ROLE = {
  role: 'power',
  name: null,
  custom: false,
  inLayout: true,
} as const

function mount(
  binding: RemoteBinding | undefined,
  handlers: {
    onLibrary?: () => void
    onBind?: () => void
    onClear?: () => void
    status?: RoleStatus
  } = {},
) {
  render(
    <CommandPanel
      role={ROLE}
      roles={[ROLE]}
      name="Power"
      status={handlers.status ?? (binding === undefined ? 'missing' : 'bound')}
      config={{ ...EMPTY_REMOTE_EDITOR_CONFIG, defaultTransmitterId: 7 }}
      binding={binding}
      devices={DEVICES}
      transmitters={[]}
      testable={false}
      testResult={null}
      onBind={handlers.onBind ?? vi.fn()}
      onUseBinding={vi.fn()}
      onLibrary={handlers.onLibrary ?? vi.fn()}
      onClear={handlers.onClear ?? vi.fn()}
      onTest={vi.fn()}
    />,
  )
}

const dialog = () => screen.queryByTestId('command-picker-dialog')

describe('CommandPanel — the command modal opens only on a click', () => {
  it('an unfinished binding shows an empty Choose row, and opens the modal only on click', () => {
    mount({ action: BLANK_ACTION })
    expect(screen.getByTestId('command-step')).toBeTruthy()
    expect(dialog()).toBeNull()
    fireEvent.click(screen.getByTestId('command-step-change'))
    expect(dialog()).not.toBeNull()
  })

  it('a stored call the vocabulary cannot name stays read-only with Change, which opens the modal', () => {
    mount({
      action: {
        kind: 'cap',
        deviceId: TV,
        cap: 'switch',
        method: 'frobnicate',
        args: { x: 1 },
      },
    })
    expect(screen.queryByTestId('command-step')).toBeNull()
    expect(dialog()).toBeNull()
    expect(screen.getByTestId('code-power').textContent).toContain('frobnicate')
    fireEvent.click(screen.getByTestId('edit-power'))
    expect(dialog()).not.toBeNull()
  })

  it('a known command reads as its call, and Change shows the sentence without popping the modal', () => {
    mount({
      action: {
        kind: 'cap',
        deviceId: TV,
        cap: 'switch',
        method: 'setState',
        args: { on: true },
      },
    })
    expect(screen.queryByTestId('command-step')).toBeNull()
    fireEvent.click(screen.getByTestId('edit-power'))
    expect(screen.getByTestId('command-step')).toBeTruthy()
    expect(dialog()).toBeNull()
  })
})

describe('CommandPanel — a role with no command', () => {
  it('says it is not available and offers the ways to give it a command', () => {
    mount(undefined)
    expect(screen.getByTestId('status-power').textContent).toBe('Not available')
    expect(screen.getByTestId('code-ways')).toBeTruthy()
  })

  it('a native role shows no ways until Override is pressed', () => {
    mount(undefined, { status: 'native' })
    expect(screen.getByTestId('native-power')).toBeTruthy()
    expect(screen.queryByTestId('code-ways')).toBeNull()
    fireEvent.click(screen.getByTestId('override-power'))
    expect(screen.getByTestId('code-ways')).toBeTruthy()
  })

  it('a bound role offers Restore native, which clears the command', () => {
    const onClear = vi.fn()
    mount(
      {
        action: { kind: 'cap', deviceId: TV, cap: 'switch', method: 'turnOn' },
      },
      { onClear },
    )
    fireEvent.click(screen.getByTestId('clear-power'))
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('the library way opens the library; Other command starts a blank command', () => {
    const onLibrary = vi.fn()
    const onBind = vi.fn()
    mount(undefined, { onLibrary, onBind })
    fireEvent.click(screen.getByTestId('way-library'))
    expect(onLibrary).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('way-other'))
    expect(onBind).toHaveBeenCalledWith(BLANK_ACTION)
  })

  it('a bound infrared key offers Change code, not the ways', () => {
    const onLibrary = vi.fn()
    mount(
      {
        action: {
          kind: 'cap',
          deviceId: 7,
          cap: 'ir-transmitter',
          method: 'send',
          args: { timings: [9000, -4500, 560, -560] },
        },
      },
      { onLibrary },
    )
    expect(screen.queryByTestId('code-ways')).toBeNull()
    fireEvent.click(screen.getByTestId('change-code-power'))
    expect(onLibrary).toHaveBeenCalledTimes(1)
  })
})
