/**
 * The buttons of a "Send notification" step: each row is a label and one
 * device command, picked through the same command modal as a "Device command"
 * step. A button carries no value, so a command with open args is refused.
 */
import type { AutomationNotifyButton } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ActionPickDraft } from '../../../../components/device-do-action/ActionPicker'
import type { CommandStep } from '../../flow/command-vocab'
import type { AutomationDevice } from '../automation-data'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useMissingDeviceIds: () => [],
  ItemFormDialog: (props: { readonly children: ReactNode; readonly footer: ReactNode }) => (
    <div data-testid="dialog">
      {props.children}
      {props.footer}
    </div>
  ),
}))

vi.mock('../../../../components/device-do-action/ActionPicker', () => ({
  ActionPicker: (props: {
    readonly value: ActionPickDraft
    readonly args: ReactNode
    readonly onChange: (next: ActionPickDraft) => void
  }) => (
    <div>
      <button
        type="button"
        data-testid="pick-vm-restart"
        onClick={() =>
          props.onChange({
            target: { kind: 'devices', ids: [5856] },
            actionId: 'workload.restart',
          })
        }
      />
      <button
        type="button"
        data-testid="pick-switch-on"
        onClick={() =>
          props.onChange({ target: { kind: 'devices', ids: [12] }, actionId: 'switch.on' })
        }
      />
      {props.value.actionId === 'switch.on' && props.args}
      <button
        type="button"
        data-testid="pick-blind-position"
        onClick={() =>
          props.onChange({
            target: { kind: 'devices', ids: [12] },
            actionId: 'cover.position',
          })
        }
      />
    </div>
  ),
}))

import { buttonFromCommand, NotifyButtons } from '../NotifyButtons'

const DEVICES: readonly AutomationDevice[] = [
  { id: 5856, name: 'CCU VM', stableId: 'vm.ccu', type: 'workload' },
  { id: 12, name: 'Kitchen blind', stableId: 'blind', type: 'cover' },
]

const RESTART: AutomationNotifyButton = {
  label: 'Riavvia VM CCU',
  deviceId: 5856,
  actionId: 'workload.restart',
}

function mount(buttons: readonly AutomationNotifyButton[] | undefined) {
  const onChange = vi.fn<(next: readonly AutomationNotifyButton[] | undefined) => void>()
  render(
    <NotifyButtons
      index={0}
      buttons={buttons}
      devices={DEVICES}
      variables={[]}
      onChange={onChange}
    />,
  )
  return onChange
}

describe('NotifyButtons', () => {
  it('shows a stored button as its label and the sentence of what it does', () => {
    mount([RESTART])
    const label = screen.getByTestId('notify-button-label-0-0')
    expect(label instanceof HTMLInputElement && label.value).toBe('Riavvia VM CCU')
    expect(screen.getByTestId('command-step-phrase').textContent).toContain('CCU VM')
  })

  it('adds an empty button, up to three', () => {
    const onChange = mount(undefined)
    fireEvent.click(screen.getByTestId('notify-button-add-0'))
    expect(onChange).toHaveBeenCalledWith([{ label: '', deviceId: 0, actionId: '' }])
  })

  it('offers no fourth button', () => {
    mount([RESTART, RESTART, RESTART])
    expect(screen.queryByTestId('notify-button-add-0')).toBeNull()
  })

  it('writes the device and the action picked in the command modal', () => {
    const onChange = mount([{ label: 'Restart', deviceId: 0, actionId: '' }])
    fireEvent.click(screen.getByTestId('command-step-change'))
    fireEvent.click(screen.getByTestId('pick-vm-restart'))
    fireEvent.click(screen.getByTestId('command-picker-confirm'))
    expect(onChange).toHaveBeenCalledWith([
      { label: 'Restart', deviceId: 5856, actionId: 'workload.restart' },
    ])
  })

  it('offers no "Turn off" row for a "Turn on": a button has nowhere to keep the time', () => {
    const onChange = mount([{ label: 'On', deviceId: 0, actionId: '' }])
    fireEvent.click(screen.getByTestId('command-step-change'))
    fireEvent.click(screen.getByTestId('pick-switch-on'))
    expect(screen.queryByTestId('command-turn-off')).toBeNull()
    fireEvent.click(screen.getByTestId('command-picker-confirm'))
    expect(onChange).toHaveBeenCalledWith([{ label: 'On', deviceId: 12, actionId: 'switch.on' }])
  })

  it('refuses a step that holds a time instead of dropping it', () => {
    const button = { label: 'On', deviceId: 0, actionId: '' }
    const step: CommandStep = {
      kind: 'command',
      target: { kind: 'devices', ids: [12] },
      actionId: 'switch.on',
    }
    expect(buttonFromCommand(button, step)).toEqual({
      ...button,
      deviceId: 12,
      actionId: 'switch.on',
    })
    expect(buttonFromCommand(button, { ...step, onFor: { seconds: 60 } })).toBeNull()
  })

  it('refuses a command that needs a value, and says why', () => {
    const onChange = mount([RESTART])
    fireEvent.click(screen.getByTestId('command-step-change'))
    fireEvent.click(screen.getByTestId('pick-blind-position'))
    fireEvent.click(screen.getByTestId('command-picker-confirm'))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByTestId('notify-button-refused-0-0')).toBeTruthy()
  })

  it('edits the label, and removing the last button removes the list', () => {
    const onChange = mount([RESTART])
    fireEvent.change(screen.getByTestId('notify-button-label-0-0'), {
      target: { value: 'Restart the VM' },
    })
    expect(onChange).toHaveBeenLastCalledWith([{ ...RESTART, label: 'Restart the VM' }])
    fireEvent.click(screen.getByTestId('notify-button-remove-0-0'))
    expect(onChange).toHaveBeenLastCalledWith(undefined)
  })
})
