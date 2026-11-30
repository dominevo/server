import { describe, expect, it } from 'vitest'
import {
  DEVICE_FAULT_ACK_MAX_BUTTONS,
  buildDeviceFaultButtons,
  deviceFaultButtonRefusal,
} from '../device-fault-buttons.js'

const owned = { ownerUserId: 'u1' }

function build(
  subject: Parameters<typeof buildDeviceFaultButtons>[0]['subject'],
  recipient: Parameters<typeof buildDeviceFaultButtons>[0]['recipient'] = owned,
) {
  const minted: { actionId: string; faultCode: string }[] = []
  const buttons = buildDeviceFaultButtons({
    subject,
    recipient,
    label: ({ faultCode, count }) => (count === 1 ? 'Confirm' : `Confirm ${faultCode}`),
    mintUrl: (input) => {
      minted.push(input)
      return `id-${input.faultCode}`
    },
  })
  return { buttons, minted }
}

describe('device fault Confirm buttons', () => {
  it('mints one button for the one fault the row froze, bound to its code', () => {
    const { buttons, minted } = build({
      kind: 'device-attention-required',
      faultCodes: ['unreach'],
    })
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toMatchObject({ label: 'Confirm', url: 'id-unreach', mode: 'background' })
    expect(minted).toEqual([{ actionId: 'device-fault-ack:unreach', faultCode: 'unreach' }])
  })

  it('names the code on each button when the row carries several faults', () => {
    const { buttons } = build({
      kind: 'device-attention-required',
      faultCodes: ['a', 'b'],
    })
    expect(buttons.map((b) => b.label)).toEqual(['Confirm a', 'Confirm b'])
  })

  it('caps the number of buttons', () => {
    const codes = ['a', 'b', 'c', 'd', 'e']
    const { buttons } = build({ kind: 'device-attention-required', faultCodes: codes })
    expect(buttons).toHaveLength(DEVICE_FAULT_ACK_MAX_BUTTONS)
  })

  it('refuses every other kind, a resolution, an episode without codes and an unowned target', () => {
    expect(deviceFaultButtonRefusal({ kind: 'device-offline', faultCodes: ['a'] }, owned)).toBe(
      'not-a-device-fault',
    )
    expect(
      deviceFaultButtonRefusal({ kind: 'device-attention-resolved', faultCodes: ['a'] }, owned),
    ).toBe('not-a-device-fault')
    expect(deviceFaultButtonRefusal({ kind: 'device-attention-required' }, owned)).toBe('no-faults')
    expect(
      deviceFaultButtonRefusal({ kind: 'device-attention-required', faultCodes: [] }, owned),
    ).toBe('no-faults')
    expect(
      deviceFaultButtonRefusal({ kind: 'device-attention-required', faultCodes: ['a'] }, {}),
    ).toBe('unowned-target')
    expect(
      deviceFaultButtonRefusal({ kind: 'device-attention-required', faultCodes: ['a'] }, owned),
    ).toBeNull()
  })

  it('mints nothing when refused', () => {
    const { buttons, minted } = build({ kind: 'device-attention-required', faultCodes: ['a'] }, {})
    expect(buttons).toEqual([])
    expect(minted).toEqual([])
  })
})
