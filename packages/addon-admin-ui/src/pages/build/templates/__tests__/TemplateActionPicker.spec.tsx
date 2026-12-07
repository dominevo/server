/**
 * An action entry reads "<action label> · <device names>", the devices named by
 * the shared resolver; an action the devices no longer offer is a warning.
 */
import { DeviceType } from '@dominevo/types'
import { DeviceFleetProvider } from '@dominevo/ui-library'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import { TemplateActionPicker } from '../TemplateActionPicker'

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
})
