// @vitest-environment jsdom
/**
 * The Frames camera filter: a button that says what the filter is, a dialog
 * with the shell list, a pick applies at once, a picked camera is removable
 * from the tray, and an empty pick reads "Any camera".
 */
import type { AddManyItem } from '@dominevo/ui-library'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CorpusCameraFilter } from '../CorpusCameraFilter'

const CAMERAS: readonly AddManyItem<number>[] = [
  { id: 101, name: 'Front gate', group: 'Gate', location: 'Gate' },
  { id: 108, name: 'Driveway', group: 'Drive', location: 'Drive' },
]

beforeAll(() => {
  class FakeResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { writable: true, value: FakeResizeObserver })
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
afterEach(cleanup)

function Harness(): ReactNode {
  const [value, setValue] = useState<readonly number[]>([])
  return (
    <CorpusCameraFilter cameras={CAMERAS} listState="answered" value={value} onChange={setValue} />
  )
}

describe('CorpusCameraFilter', () => {
  it('says Any camera, applies a pick at once and removes it from the tray', () => {
    render(<Harness />)
    const trigger = screen.getByTestId('corpus-camera-filter')
    expect(trigger.textContent).toContain('Any camera')
    fireEvent.click(trigger)
    const list = screen.getByTestId('corpus-camera-list')
    fireEvent.click(within(list).getByRole('checkbox', { name: /Front gate/ }))
    expect(trigger.textContent).toContain('1 camera')
    fireEvent.click(within(list).getByRole('button', { name: 'Remove Front gate' }))
    expect(trigger.textContent).toContain('Any camera')
  })
})
