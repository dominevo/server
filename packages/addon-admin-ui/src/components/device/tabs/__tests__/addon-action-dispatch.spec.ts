import { describe, expect, it, vi } from 'vitest'
import type { ConfigSectionWithValues } from '../../../../types/config-ui'
import { dispatchAddonAction, findAddonActionTarget } from '../addon-action-dispatch'

const sections: ConfigSectionWithValues[] = [
  {
    id: 'buttons',
    title: 'Buttons',
    fields: [
      {
        type: 'group',
        key: 'g',
        label: 'g',
        fields: [
          {
            type: 'addon-action-button',
            key: 'buttonEvents_A:1',
            label: 'Key 1',
            addonId: 'provider-homematic',
            action: 'setButtonEvents',
            buttonLabel: 'Go',
          },
        ],
      },
    ],
  },
]

describe('findAddonActionTarget (planning#1086)', () => {
  it('resolves the owning addon of a nested addon-action-button', () => {
    expect(findAddonActionTarget(sections, 'setButtonEvents', 'buttonEvents_A:1')).toEqual({
      addonId: 'provider-homematic',
      action: 'setButtonEvents',
    })
  })
  it('returns null for an unknown key or action', () => {
    expect(findAddonActionTarget(sections, 'setButtonEvents', 'nope')).toBeNull()
    expect(findAddonActionTarget(sections, 'other', 'buttonEvents_A:1')).toBeNull()
  })
})

describe('dispatchAddonAction (planning#1086)', () => {
  const target = { addonId: 'provider-homematic', action: 'setButtonEvents' }
  it('calls addons.custom with addonId, action and input', async () => {
    const mutate = vi.fn().mockResolvedValue({ ok: true })
    const input = { address: 'A:1', enabled: true }
    const result = await dispatchAddonAction({ addons: { custom: { mutate } } }, target, input)
    expect(result).toEqual({ ok: true })
    expect(mutate).toHaveBeenCalledWith({
      addonId: 'provider-homematic',
      action: 'setButtonEvents',
      input,
    })
  })
  it('lets an error reach the caller', async () => {
    const mutate = vi.fn().mockRejectedValue(new Error('ccu refused'))
    await expect(
      dispatchAddonAction({ addons: { custom: { mutate } } }, target, {}),
    ).rejects.toThrow('ccu refused')
  })
})
