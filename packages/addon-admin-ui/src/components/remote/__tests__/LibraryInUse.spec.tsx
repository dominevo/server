/**
 * The file the remote remembers: it feeds a suggestion for the SELECTED key's role
 * (and only that role), and the footer says when the file cannot be read just now.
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
const raw = (timings: number[]): IrLibraryCommandOut['code'] => ({ kind: 'raw', timings })
const COMMANDS: readonly IrLibraryCommandOut[] = [
  { name: 'Power', group: 'command', code: raw([4500, -4500, 560, -560]) },
  { name: 'Vol_up', group: 'command', code: raw([9000, -4500, 560, -560]) },
]

let sources: readonly IrLibrarySource[] = [SOURCE]
let read: unknown
const send = vi.fn(async (_input: unknown) => ({}))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useIrLibraryDescribe: () => ({ data: sources, status: 'success' }),
  useIrLibraryReadFile: () => ({ data: read, status: 'success' }),
  useIrTransmitterSend: () => ({ mutateAsync: send, isPending: false }),
}))

import { LibraryFileInUse, LibrarySuggestion } from '../LibraryInUse'
import type { BindableRole } from '../remote-config-model'

const ROLE = (r: string): BindableRole => ({ role: r, name: null, custom: false, inLayout: true })
const WITH_FILE: RemoteEditorConfig = {
  ...EMPTY_REMOTE_EDITOR_CONFIG,
  irLibraryFile: { sourceId: 'flipper-irdb', fileId: 'TVs/a.ir' },
}

beforeEach(() => {
  sources = [SOURCE]
  read = { status: 'ok', name: 'a.ir', commands: COMMANDS, skipped: [] }
  send.mockClear()
})

describe('LibrarySuggestion', () => {
  it('offers the remembered file command for the selected key, and Use hands its binding over', () => {
    const onUse = vi.fn()
    render(
      <LibrarySuggestion
        config={WITH_FILE}
        role={ROLE('volume_up')}
        transmitterId={7}
        onUse={onUse}
      />,
    )
    expect(screen.getByTestId('library-suggestion').textContent).toContain('Vol_up')
    fireEvent.click(screen.getByTestId('library-suggestion-use'))
    expect(onUse.mock.calls[0]?.[0].action.args.timings).toEqual([9000, -4500, 560, -560])
  })

  it('offers a different command for a different key', () => {
    render(
      <LibrarySuggestion
        config={WITH_FILE}
        role={ROLE('power')}
        transmitterId={7}
        onUse={vi.fn()}
      />,
    )
    expect(screen.getByTestId('library-suggestion').textContent).toContain('Power')
    expect(screen.getByTestId('library-suggestion').textContent).not.toContain('Vol_up')
  })

  it('offers nothing for a key the file has no command for', () => {
    render(
      <LibrarySuggestion
        config={WITH_FILE}
        role={ROLE('mute')}
        transmitterId={7}
        onUse={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('library-suggestion')).toBeNull()
  })

  it('offers nothing while no file is remembered', () => {
    render(
      <LibrarySuggestion
        config={EMPTY_REMOTE_EDITOR_CONFIG}
        role={ROLE('power')}
        transmitterId={7}
        onUse={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('library-suggestion')).toBeNull()
  })

  it('Test sends the suggested code through the transmitter', async () => {
    render(
      <LibrarySuggestion
        config={WITH_FILE}
        role={ROLE('power')}
        transmitterId={7}
        onUse={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('library-suggestion-test'))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      deviceId: 7,
      timings: [4500, -4500, 560, -560],
    })
  })
})

describe('LibraryFileInUse', () => {
  it('shows nothing without a remembered file', () => {
    render(
      <LibraryFileInUse
        config={EMPTY_REMOTE_EDITOR_CONFIG}
        roles={[ROLE('power')]}
        transmitterId={7}
        onChange={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('library-in-use')).toBeNull()
  })

  it('names the file, and Change reopens the library', () => {
    const onChange = vi.fn()
    render(
      <LibraryFileInUse
        config={WITH_FILE}
        roles={[ROLE('power')]}
        transmitterId={7}
        onChange={onChange}
      />,
    )
    expect(screen.getByTestId('library-in-use').textContent).toContain('a.ir')
    fireEvent.click(screen.getByTestId('library-in-use-change'))
    expect(onChange).toHaveBeenCalled()
  })

  it('says the file is unknown when its source failed, rather than showing it as empty', () => {
    sources = [{ ...SOURCE, status: 'failed', error: { reason: 'unreachable', message: 'down' } }]
    read = undefined
    render(
      <LibraryFileInUse
        config={WITH_FILE}
        roles={[ROLE('power')]}
        transmitterId={7}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('library-in-use').textContent).toMatch(/unknown/i)
  })
})
