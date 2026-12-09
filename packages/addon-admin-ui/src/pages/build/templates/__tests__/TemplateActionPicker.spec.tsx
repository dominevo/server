/**
 * An action entry reads "<action label> · <device names>", the devices named by
 * the shared resolver; an action the devices no longer offer is a warning.
 */
import { DeviceType } from '@dominevo/types'
import { DeviceFleetProvider } from '@dominevo/ui-library'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import type { CommandStep } from '../../flow/command-vocab'
import { TemplateActionPicker } from '../TemplateActionPicker'

const NEXT: CommandStep = {
  kind: 'command',
  target: { kind: 'devices', ids: [7] },
  actionId: 'switch.on',
}

// The dialog itself (the shared command picker) is covered by its own spec; here only how the
// template field opens it, what it hands it and what it does with the answer.
vi.mock('../../flow/CommandStep', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../flow/CommandStep')>()),
  CommandPickerDialog: (props: {
    readonly step: CommandStep
    readonly singleTarget: boolean
    readonly allowTriggerDevice?: boolean
    readonly confirmLabel?: string
    readonly onCancel: () => void
    readonly onConfirm: (next: CommandStep) => void
  }) => (
    <div data-testid="command-picker-dialog">
      <output data-testid="dialog-step">{JSON.stringify(props.step)}</output>
      <output data-testid="dialog-flags">
        {String(props.singleTarget)}|{String(props.allowTriggerDevice)}|{props.confirmLabel}
      </output>
      <button type="button" data-testid="dialog-confirm" onClick={() => props.onConfirm(NEXT)} />
      <button type="button" data-testid="dialog-cancel" onClick={props.onCancel} />
    </div>
  ),
}))

vi.mock('../../../../../../ui-library/src/generated/system-hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useDeviceManagerListAreas: () => ({
      data: [{ id: 'kitchen', name: 'Kitchen', parentId: null }],
    }),
  }
})

vi.mock('../../../../components/device-do-action/use-device-bound-caps', () => ({
  useDevicesBoundCaps: () => ({ data: new Map([[7, ['switch']]]) }),
}))

const FLEET = [
  {
    id: 7,
    name: 'Lamp',
    stableId: 's7',
    type: 'switch',
    parentDeviceId: null,
    location: 'Kitchen',
  },
]

describe('TemplateActionPicker', () => {
  it('names an entry by the action label and the shared device name', () => {
    render(
      <DeviceFleetProvider devices={FLEET}>
        <TemplateActionPicker
          devices={FLEET}
          value={[
            { kind: 'command', target: { kind: 'devices', ids: [7] }, actionId: 'switch.toggle' },
          ]}
          onChange={vi.fn()}
        />
      </DeviceFleetProvider>,
    )
    expect(screen.getByTestId('dap-entry').textContent).toContain('Toggle · Lamp')
  })

  it('a legacy room target is named by its room and offers no action (it selects nothing)', () => {
    render(
      <DeviceFleetProvider devices={FLEET}>
        <TemplateActionPicker
          devices={FLEET}
          value={[
            {
              kind: 'command',
              target: { kind: 'domain', deviceType: DeviceType.Switch, roomId: 'Kitchen' },
              actionId: 'switch.toggle',
            },
          ]}
          onChange={vi.fn()}
        />
      </DeviceFleetProvider>,
    )
    expect(screen.getByTestId('dap-entry').textContent).toMatch(
      /switch\.toggle · all .+ in Kitchen/,
    )
  })

  const STORED: CommandStep = {
    kind: 'command',
    target: { kind: 'devices', ids: [7] },
    actionId: 'switch.toggle',
  }
  const mountList = (value: readonly CommandStep[], extra: { maxItems?: number } = {}) => {
    const onChange = vi.fn()
    render(
      <DeviceFleetProvider devices={FLEET}>
        <TemplateActionPicker devices={FLEET} value={value} onChange={onChange} {...extra} />
      </DeviceFleetProvider>,
    )
    return onChange
  }

  it('Add opens the command picker on an empty step and appends what it confirms', () => {
    const onChange = mountList([STORED])
    expect(screen.queryByTestId('command-picker-dialog')).toBeNull()
    fireEvent.click(screen.getByTestId('dap-add'))
    expect(screen.getByTestId('dialog-step').textContent).toContain('"ids":[]')
    expect(screen.getByTestId('dialog-flags').textContent).toBe('false|false|Add')
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    expect(onChange).toHaveBeenCalledWith([STORED, NEXT])
    expect(screen.queryByTestId('command-picker-dialog')).toBeNull()
  })

  it('a click on an entry reopens the picker on it and replaces it in place', () => {
    const onChange = mountList([STORED, STORED])
    fireEvent.click(screen.getAllByRole('button', { name: /^Toggle · Lamp$/ })[1] as HTMLElement)
    expect(screen.getByTestId('dialog-step').textContent).toContain('switch.toggle')
    expect(screen.getByTestId('dialog-flags').textContent).toBe('false|false|Save')
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    expect(onChange).toHaveBeenCalledWith([STORED, NEXT])
  })

  it('Cancel changes nothing; × removes the entry; the cap on entries disables Add', () => {
    const onChange = mountList([STORED], { maxItems: 1 })
    expect(screen.getByTestId('dap-add').hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /Remove Toggle · Lamp/ }))
    expect(onChange).toHaveBeenCalledWith([])
  })

  it('Cancel closes the dialog without writing', () => {
    const onChange = mountList([])
    fireEvent.click(screen.getByTestId('dap-add'))
    fireEvent.click(screen.getByTestId('dialog-cancel'))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByTestId('command-picker-dialog')).toBeNull()
  })
})
