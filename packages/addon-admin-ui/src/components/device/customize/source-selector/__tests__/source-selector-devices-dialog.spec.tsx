/**
 * "Change" on a linked source opens the pick-one dialog with the stored device
 * already picked: its row is checked, the tray names it, Confirm is enabled, and
 * a different stored device (another row's Change) replaces it on reopen.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import type { AssignmentCandidate } from '../../assignments/assignment-candidates'
import { installDialogPolyfill } from '../../assignments/__tests__/dialog-polyfill'
import type { Known } from '../../known'
import { SourceSelectorDevicesDialog } from '../SourceSelectorDevicesDialog'

beforeAll(installDialogPolyfill)

function candidate(deviceId: number, name: string): AssignmentCandidate {
  return {
    deviceId,
    ref: { addonId: 'provider-homeassistant', stableId: `ha:${deviceId}` },
    name,
    detail: null,
    meta: null,
    caps: [],
    value: null,
  }
}

const CANDIDATES: Known<readonly AssignmentCandidate[]> = {
  kind: 'known',
  value: [candidate(11, 'Washer plug'), candidate(12, 'Dryer plug')],
}

function dialog(currentId: number | null, open = true): React.ReactElement {
  return (
    <SourceSelectorDevicesDialog
      open={open}
      title="Pick a device"
      selection="single"
      candidates={CANDIDATES}
      currentId={currentId}
      confirmLabel={() => 'Use this device'}
      onConfirm={vi.fn()}
      onClose={vi.fn()}
    />
  )
}

function checkedRadios(): string[] {
  return screen
    .getAllByRole('radio')
    .filter((radio) => radio instanceof HTMLInputElement && radio.checked)
    .map((radio) => radio.getAttribute('aria-label') ?? radio.closest('label')?.textContent ?? '')
}

describe('SourceSelectorDevicesDialog single — Change preselects the stored device', () => {
  it('shows the stored device checked and in the tray, Confirm enabled, and follows a new currentId', () => {
    const { rerender } = render(dialog(11))
    const washer = screen.getByRole('radio', { name: /Washer plug/ })
    expect(washer instanceof HTMLInputElement && washer.checked).toBe(true)
    expect(checkedRadios()).toHaveLength(1)
    expect(screen.getByTestId('customize-device-picker').textContent).toContain('Washer plug')
    expect(screen.getByRole('button', { name: 'Use this device' }).hasAttribute('disabled')).toBe(
      false,
    )

    // closed, then reopened for another row: the new stored device is the pick
    rerender(dialog(11, false))
    rerender(dialog(12))
    const dryer = screen.getByRole('radio', { name: /Dryer plug/ })
    expect(dryer instanceof HTMLInputElement && dryer.checked).toBe(true)
    const washerAgain = screen.getByRole('radio', { name: /Washer plug/ })
    expect(washerAgain instanceof HTMLInputElement && washerAgain.checked).toBe(false)
  })

  it('with no stored device nothing is picked and Confirm waits', () => {
    render(dialog(null))
    expect(checkedRadios()).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Use this device' }).hasAttribute('disabled')).toBe(
      true,
    )
    fireEvent.click(screen.getByRole('radio', { name: /Dryer plug/ }))
    expect(screen.getByRole('button', { name: 'Use this device' }).hasAttribute('disabled')).toBe(
      false,
    )
  })
})
