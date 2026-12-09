import { describe, expect, it } from 'vitest'
import type { ConfigSectionWithValues } from '../../../../types/config-ui'
import { findAddonActionTarget } from '../addon-action-dispatch'

const sections = [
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
] as unknown as ConfigSectionWithValues[]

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
