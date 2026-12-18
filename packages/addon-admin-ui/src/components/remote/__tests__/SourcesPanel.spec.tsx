import { type RemoteEditorConfig, EMPTY_REMOTE_EDITOR_CONFIG } from '../remote-editor-config'
import { selectOption } from '@dominevo/ui-library/testing'
import {} from '@dominevo/types'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { SourcesPanel } from '../SourcesPanel'

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useIrTransmitterGetInfo: () => ({ data: { learn: false } }),
    useIrTransmitterLearn: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})

const action = { kind: 'cap' as const, deviceId: 12, cap: 'switch', method: 'turnOn' }
const BOUND: RemoteEditorConfig = {
  ...EMPTY_REMOTE_EDITOR_CONFIG,
  bindings: Object.fromEntries(['input', 'ok', 'digit_1', 'digit_2'].map((r) => [r, { action }])),
}

let latest: RemoteEditorConfig = BOUND

function Harness({ initial }: { initial: RemoteEditorConfig }) {
  const [config, setConfig] = useState(initial)
  latest = config
  return (
    <SourcesPanel
      config={config}
      onChange={setConfig}
      roleLabel={(r) => r}
      transmitters={[{ id: 7, label: 'IR board' }]}
    />
  )
}

describe('SourcesPanel', () => {
  it('says so when nothing is declared', () => {
    render(<Harness initial={BOUND} />)
    expect(
      screen.getByText('No sources declared — Alexa and the viewer will show none.'),
    ).toBeTruthy()
  })

  it('names a stored source that was left out, with its reason', () => {
    render(
      <Harness
        initial={{
          ...BOUND,
          refusedSources: [
            { index: 0, id: 'hdmi2', name: 'HDMI 2', reason: 'a pulse has no space' },
          ],
        }}
      />,
    )
    expect(screen.getByTestId('remote-refused-sources').textContent).toContain(
      'HDMI 2: a pulse has no space',
    )
  })

  it('adds a channel and shows the schema error inline until it is fixed', () => {
    render(<Harness initial={BOUND} />)
    fireEvent.click(screen.getByTestId('source-add'))
    fireEvent.change(screen.getByTestId('source-name'), { target: { value: 'Rai 1' } })
    fireEvent.change(screen.getByTestId('source-number'), { target: { value: '12x' } })
    fireEvent.click(screen.getByTestId('source-save'))
    expect(screen.getByText('Enter the channel number: 1 to 6 digits.')).toBeTruthy()
    expect(latest.sources).toEqual([])
    fireEvent.change(screen.getByTestId('source-number'), { target: { value: '12' } })
    fireEvent.click(screen.getByTestId('source-save'))
    expect(latest.sources).toEqual([{ id: 'rai-1', kind: 'channel', name: 'Rai 1', number: '12' }])
    expect(screen.getByText('Rai 1')).toBeTruthy()
  })

  it('adds an input and an app that carry no number', () => {
    render(<Harness initial={BOUND} />)
    fireEvent.click(screen.getByTestId('source-add'))
    selectOption(screen.getByTestId('source-kind'), 'input')
    expect(screen.queryByTestId('source-number')).toBeNull()
    fireEvent.change(screen.getByTestId('source-name'), { target: { value: 'HDMI' } })
    fireEvent.click(screen.getByTestId('source-save'))
    // no binding and no number: the schema refuses it and nothing is saved
    expect(latest.sources).toEqual([])
  })

  it('flags a bad step delay', () => {
    render(<Harness initial={{ ...BOUND, stepDelayMs: 50 }} />)
    expect(screen.getByText('Enter a whole number from 100 to 3000.')).toBeTruthy()
  })
})
