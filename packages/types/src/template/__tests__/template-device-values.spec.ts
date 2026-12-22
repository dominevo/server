import { describe, expect, it } from 'vitest'
import type { TemplateInputValues } from '../../automation/template-link.js'
import type { TemplateInput } from '../automation-template.js'
import { mapTemplateValueDevices, templateValueDeviceIds } from '../template-device-values.js'

const FROM = 11
const TO = 22

const inputs: readonly TemplateInput[] = [
  { key: 'target', label: 'Target', kind: 'device' },
  { key: 'many', label: 'Many', kind: 'device', multiple: true },
  { key: 'state', label: 'State', kind: 'device-state', optional: true },
  { key: 'limit', label: 'Limit', kind: 'condition', optional: true },
  { key: 'seconds', label: 'Seconds', kind: 'number' },
  {
    key: 'buttons',
    label: 'Buttons',
    kind: 'group',
    inputs: [
      { key: 'device', label: 'Device', kind: 'device' },
      { key: 'steps', label: 'Steps', kind: 'entries', entry: 'step', allow: ['command'] },
    ],
  },
]

describe('mapTemplateValueDevices — the device ids an instance stores, by the input that declares them', () => {
  const values: TemplateInputValues = {
    target: FROM,
    many: [FROM, TO, 3],
    state: { deviceId: FROM, cap: 'cover', fieldPath: 'position', operator: 'gt', value: 10 },
    limit: {
      kind: 'device-is',
      deviceId: FROM,
      cap: 'switch',
      fieldPath: 'on',
      operator: 'eq',
      value: true,
    },
    seconds: FROM,
    buttons: [
      {
        device: FROM,
        steps: [
          { kind: 'command', target: { kind: 'devices', ids: [FROM] }, actionId: 'cover.open' },
        ],
      },
    ],
  }

  it('re-points a device, a list, a device-state, a condition, and a group row with its entries', () => {
    const out = mapTemplateValueDevices(inputs, values, (id) => (id === FROM ? TO : id))
    expect(out.changed).toBe(true)
    expect(out.values).toEqual({
      target: TO,
      many: [TO, 3],
      state: { deviceId: TO, cap: 'cover', fieldPath: 'position', operator: 'gt', value: 10 },
      limit: {
        kind: 'device-is',
        deviceId: TO,
        cap: 'switch',
        fieldPath: 'on',
        operator: 'eq',
        value: true,
      },
      seconds: FROM,
      buttons: [
        {
          device: TO,
          steps: [
            { kind: 'command', target: { kind: 'devices', ids: [TO] }, actionId: 'cover.open' },
          ],
        },
      ],
    })
  })

  it('lists the ids named, and never a number input', () => {
    expect([...templateValueDeviceIds(inputs, values)].sort()).toEqual([3, FROM, TO].sort())
    const none = mapTemplateValueDevices(inputs, { target: 5, seconds: FROM }, (id) =>
      id === FROM ? TO : id,
    )
    expect(none.changed).toBe(false)
  })
})
