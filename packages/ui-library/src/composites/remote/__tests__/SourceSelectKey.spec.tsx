import type { RemoteLayoutButton, RemoteSource } from '@dominevo/types'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SourceSelectKey } from '../SourceSelectKey'

const mutateAsync = vi.fn()

vi.mock('../../../generated/system-hooks', () => ({
  useRemoteSendMediaCommand: () => ({ mutateAsync, isPending: false }),
}))

const SOURCES: readonly RemoteSource[] = [
  { id: 'rai-1', name: 'Rai 1', kind: 'channel', number: '1' },
  { id: 'hdmi-1', name: 'HDMI 1', kind: 'input' },
]
const PLACEMENT = { gridRow: '1 / span 1', gridColumn: '1 / span 1' }

function key(extra: Partial<RemoteLayoutButton>): RemoteLayoutButton {
  return {
    id: 'k',
    row: 0,
    col: 0,
    rowSpan: 1,
    colSpan: 1,
    role: 'source_select',
    ...extra,
  }
}

function mount(button: RemoteLayoutButton): void {
  render(
    <SourceSelectKey
      deviceId={7}
      button={button}
      sources={SOURCES}
      current=""
      placement={PLACEMENT}
    />,
  )
}

describe('SourceSelectKey', () => {
  beforeEach(() => {
    // jsdom does not implement <dialog>.showModal()/close()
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
    mutateAsync.mockReset()
    mutateAsync.mockResolvedValue({ status: 'sent', sends: 1 })
  })

  it('without a source id opens the picker of every source', () => {
    mount(key({}))
    fireEvent.click(screen.getByTestId('remote-grid-button-k'))
    expect(screen.getByTestId('source-picker')).toBeTruthy()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('with a source id selects that source on a tap, no picker', async () => {
    mount(key({ sourceId: 'hdmi-1' }))
    expect(screen.getByTestId('remote-grid-button-k').textContent).toContain('HDMI 1')
    fireEvent.click(screen.getByTestId('remote-grid-button-k'))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    expect(mutateAsync).toHaveBeenCalledWith({
      deviceId: 7,
      command: 'selectSource',
      source: 'HDMI 1',
      repeat: 1,
    })
    expect(screen.queryByTestId('source-picker')).toBeNull()
  })

  it('names a refusal instead of staying silent', async () => {
    mutateAsync.mockResolvedValue({
      status: 'refused',
      reason: 'unknown-source',
      detail: 'x',
    })
    mount(key({ sourceId: 'hdmi-1' }))
    fireEvent.click(screen.getByTestId('remote-grid-button-k'))
    expect(await screen.findByTestId('source-picker-failure')).toBeTruthy()
  })

  it('draws nothing for a source the player no longer declares', () => {
    mount(key({ sourceId: 'gone' }))
    expect(screen.queryByTestId('remote-grid-button-k')).toBeNull()
  })
})
