/**
 * The commands of one library file: a failed read is an error (never "no
 * commands"), Test sends the converted timings through the transmitter, Use hands
 * the binding over, the file is remembered only when asked, and a code that cannot
 * be converted says so.
 */
import { type RemoteEditorConfig, EMPTY_REMOTE_EDITOR_CONFIG } from '../remote-editor-config'
import { type IrLibraryCommandOut, type IrLibrarySource } from '@dominevo/types'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'

const SOURCE: IrLibrarySource = {
  id: 'flipper-irdb',
  label: 'Flipper-IRDB',
  format: 'flipper',
  addonId: 'core-blocks',
  status: 'ok',
  categories: [],
}
const FILE = { fileId: 'TVs/a.ir', name: 'a.ir', path: 'TVs/a.ir', commandCount: 4 }
const TIMINGS = [4500, -4500, 560, -1690, 560, -560]
const raw = (timings: number[]): IrLibraryCommandOut['code'] => ({
  kind: 'raw',
  timings,
  settings: { carrierHz: 38000 },
})

const COMMANDS: readonly IrLibraryCommandOut[] = [
  { name: 'Power', group: 'command', code: raw(TIMINGS) },
  { name: 'Vol_up', group: 'command', code: raw([9000, -4500, 560, -560]) },
  { name: 'Netflix', group: 'command', code: raw([8000, -4000, 500, -500]) },
  { name: 'Broken', group: 'command', code: { kind: 'pronto', code: 'zz' } },
]

let read: unknown
const send = vi.fn(async (_input: unknown) => ({}))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useIrLibraryReadFile: () => ({ data: read, status: 'success', refetch: vi.fn() }),
  useIrTransmitterSend: () => ({ mutateAsync: send, isPending: false }),
}))

import { IrLibraryCommands } from '../IrLibraryCommands'
import type { BindableRole } from '../remote-config-model'

const ROLE = (r: string): BindableRole => ({ role: r, name: null, custom: false, inLayout: true })

function mount(
  over: {
    config?: RemoteEditorConfig
    onUse?: ReturnType<typeof vi.fn>
    onBindAll?: ReturnType<typeof vi.fn>
  } = {},
) {
  const onUse = over.onUse ?? vi.fn()
  const onBindAll = over.onBindAll ?? vi.fn()
  render(
    <IrLibraryCommands
      target={{ source: SOURCE, file: FILE }}
      role={ROLE('power')}
      roleLabel="Power"
      roles={[ROLE('power'), ROLE('volume_up'), ROLE('mute')]}
      roleLabelOf={(r) => r}
      config={over.config ?? EMPTY_REMOTE_EDITOR_CONFIG}
      transmitterId={7}
      onUse={onUse}
      onBindAll={onBindAll}
    />,
  )
  return { onUse, onBindAll }
}

beforeEach(() => {
  send.mockClear()
  read = { status: 'ok', name: 'a.ir', commands: COMMANDS, skipped: [] }
})

describe('IrLibraryCommands', () => {
  it('shows a file it could not read as an error, never as a file with no commands', () => {
    read = { status: 'failed', error: { reason: 'unreachable', message: 'down' } }
    mount()
    expect(screen.getAllByText(/reach/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/no commands/i)).toBeNull()
    expect(screen.queryByTestId('library-commands')).toBeNull()
  })

  it('puts the command the file offers for the selected key first', () => {
    mount()
    expect(screen.getByTestId('library-suggested').textContent).toContain('Power')
  })

  it('Test sends the converted timings and settings through the transmitter', async () => {
    mount()
    fireEvent.click(screen.getByTestId('library-test-Vol_up'))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith({
      deviceId: 7,
      timings: [9000, -4500, 560, -560],
      settings: { carrierHz: 38000 },
    })
    expect((await screen.findAllByText(/sent/i)).length).toBeGreaterThan(0)
  })

  it('Use hands the key the binding of that command, remembering the file by default', () => {
    const { onUse } = mount()
    fireEvent.click(screen.getByTestId('library-use-Vol_up'))
    expect(onUse).toHaveBeenCalledTimes(1)
    const [match, remember] = onUse.mock.calls[0] ?? []
    expect(match.role).toBe('power')
    expect(match.binding.action.args.timings).toEqual([9000, -4500, 560, -560])
    expect(remember).toEqual({ sourceId: 'flipper-irdb', fileId: 'TVs/a.ir' })
  })

  it('does not remember the file when the box is cleared', () => {
    const { onUse } = mount()
    fireEvent.click(screen.getByTestId('library-remember'))
    fireEvent.click(screen.getByTestId('library-use-Vol_up'))
    expect(onUse.mock.calls[0]?.[1]).toBeNull()
  })

  it('says so when a code cannot be converted, instead of doing nothing', () => {
    const { onUse } = mount()
    fireEvent.click(screen.getByTestId('library-use-Broken'))
    fireEvent.click(screen.getByTestId('library-test-Broken'))
    expect(onUse).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(screen.getAllByText(/cannot be used or tested/i).length).toBeGreaterThan(0)
  })

  it('Bind all fills the free keys, adds a button for a command with no key, and lists what it skipped', () => {
    read = {
      status: 'ok',
      name: 'a.ir',
      commands: COMMANDS,
      skipped: [{ name: 'Gone', reason: 'unsupported protocol' }],
    }
    const config: RemoteEditorConfig = {
      ...EMPTY_REMOTE_EDITOR_CONFIG,
      bindings: {
        power: {
          action: {
            kind: 'cap',
            deviceId: 7,
            cap: 'ir-transmitter',
            method: 'send',
            args: { timings: [1, -1] },
          },
        },
      },
    }
    const { onBindAll } = mount({ config })
    expect(screen.getByTestId('library-skipped').textContent).toContain(
      'Gone: unsupported protocol',
    )
    expect(screen.getByTestId('library-adds').textContent).toMatch(/1 command/)
    fireEvent.click(screen.getByTestId('library-bind-all'))
    const [draft, remember] = onBindAll.mock.calls[0] ?? []
    // power is bound already: left alone; volume_up is free; Netflix has no key yet
    expect(Object.keys(draft.bindings).sort()).toEqual(['custom:netflix', 'volume_up'])
    expect(draft.customButtons.map((b: { name: string }) => b.name)).toEqual(['Netflix'])
    expect(remember).toEqual({ sourceId: 'flipper-irdb', fileId: 'TVs/a.ir' })
  })
})
