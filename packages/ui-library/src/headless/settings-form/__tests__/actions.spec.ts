import { SECRET_CLEAR } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  actionCall,
  assignResult,
  findAddonActionTarget,
  formatSuccess,
  resolveActionParams,
} from '../actions'

describe('actions', () => {
  it('resolves parameters from the form, skipping empty values and a pending Clear', () => {
    expect(
      resolveActionParams(
        {
          paramsStatic: { fixed: 1 },
          paramsFromForm: { a: 'fa', b: 'fb', c: 'fc' },
        },
        { fa: 'x', fb: '', fc: SECRET_CLEAR },
      ),
    ).toEqual({ fixed: 1, a: 'x' })
  })

  it('describes an addon button as one addons.custom call, with the device and the prompt', () => {
    const call = actionCall(
      {
        type: 'addon-action-button',
        key: 'k',
        label: 'L',
        addonId: 'cf',
        action: 'list-zones',
        buttonLabel: 'Go',
        includeDeviceId: true,
        paramsFromForm: { token: 'apiToken' },
        prompt: { param: 'code' },
      },
      { values: { apiToken: 't' }, deviceId: 4, promptValue: '123' },
    )
    expect(call).toEqual({
      cap: 'addons',
      method: 'custom',
      input: {
        addonId: 'cf',
        action: 'list-zones',
        input: { token: 't', deviceId: 4, code: '123' },
      },
    })
  })

  it('describes a device button as runDeviceAction, and refuses one with no device', () => {
    const field = {
      type: 'device-action-button',
      key: 'k',
      label: 'L',
      action: 'reboot',
      buttonLabel: 'Reboot',
    } as const
    expect(actionCall(field, { values: {}, deviceId: 9 })).toEqual({
      cap: 'device-manager',
      method: 'runDeviceAction',
      input: { deviceId: 9, action: 'reboot', input: {} },
    })
    expect(actionCall(field, { values: {} })).toBeNull()
  })

  it('assigns string results to form keys and fills the success line', () => {
    expect(
      assignResult(
        { assignResult: { token: 'newToken', n: 'count' } },
        { newToken: 'abc', count: 3 },
      ),
    ).toEqual({
      token: 'abc',
    })
    expect(formatSuccess({ successMessage: 'Made {name}' }, { name: 'zone-1' })).toBe('Made zone-1')
    expect(formatSuccess({}, null)).toBe('Done.')
  })

  it('finds the addon an action button belongs to, through groups', () => {
    const sections = [
      {
        fields: [
          {
            type: 'group',
            key: 'g',
            fields: [
              {
                type: 'addon-action-button',
                key: 'k',
                action: 'a',
                addonId: 'cf',
              },
            ],
          },
        ],
      },
    ]
    expect(findAddonActionTarget(sections, 'a', 'k')).toEqual({
      addonId: 'cf',
      action: 'a',
    })
    expect(findAddonActionTarget(sections, 'a', 'other')).toBeNull()
  })
})
