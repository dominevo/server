import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// One module-scope gate decides the branch (`kit-extras.ts`), so each case re-imports with its own mock.
const FakeSelector = (): null => null
const Selector = vi.fn(FakeSelector)

async function load(selector: typeof Selector | undefined): Promise<{
  readonly picker: typeof import('../editor/DevicePickerSheet.js')
  readonly chooser: typeof import('../phone-camera-chooser.js')
  readonly selectorSheet: unknown
  readonly legacySheet: unknown
}> {
  vi.resetModules()
  vi.doMock('../kit-extras.js', () => ({ KitSelector: selector }))
  vi.doMock('@dominevo/viewer-kit', () => ({ SelectRow: function SelectRow(): null { return null } }))
  vi.doMock('../NcUi.js', () => ({ CardRow: function CardRow(): null { return null } }))
  vi.doMock('../editor/SelectorDevicePickerSheet.js', () => ({ SelectorDevicePickerSheet: function SelectorDevicePickerSheet(): null { return null } }))
  vi.doMock('../editor/LegacyDevicePickerSheet.js', () => ({ LegacyDevicePickerSheet: function LegacyDevicePickerSheet(): null { return null } }))
  const picker = await import('../editor/DevicePickerSheet.js')
  const chooser = await import('../phone-camera-chooser.js')
  const selectorSheet = (await import('../editor/SelectorDevicePickerSheet.js')).SelectorDevicePickerSheet
  const legacySheet = (await import('../editor/LegacyDevicePickerSheet.js')).LegacyDevicePickerSheet
  return { picker, chooser, selectorSheet, legacySheet }
}

afterEach(() => {
  vi.doUnmock('../kit-extras.js')
  vi.resetModules()
})

const PICKER_PROPS = { title: 'Cameras', devices: [], state: 'ready', value: [], onChange: () => undefined, onClose: () => undefined } as never

describe('the rule editor device picker follows the host', () => {
  it('a host with the kit Selector gets the Selector sheet', async () => {
    const m = await load(Selector)
    const el = m.picker.DevicePickerSheet(PICKER_PROPS)
    expect(el.type).toBe(m.selectorSheet)
  })
  it('an older host keeps the legacy sheet', async () => {
    const m = await load(undefined)
    const el = m.picker.DevicePickerSheet(PICKER_PROPS)
    expect(el.type).toBe(m.legacySheet)
  })
})

describe('the phone camera chooser follows the host', () => {
  const props = {
    label: 'Camera',
    choices: [{ value: 0, label: 'None' }, { value: 7, label: 'Door' }],
    cameraId: 7,
    onChange: vi.fn(),
  }
  it('a host with the kit Selector draws one single Selector', async () => {
    const m = await load(Selector)
    const el = m.chooser.PhoneCameraChooser(props)
    const inner = (el.props as { children: React.ReactElement<Record<string, unknown>> }).children
    expect(inner.type).toBe(Selector)
    expect(inner.props['kind']).toBe('single')
    expect(inner.props['value']).toBe('7')
    ;(inner.props['onChange'] as (id: string) => void)('0')
    expect(props.onChange).toHaveBeenLastCalledWith(null)
  })
  it('an older host keeps the SelectRow', async () => {
    const m = await load(undefined)
    const el = m.chooser.PhoneCameraChooser(props)
    expect((el.type as { name: string }).name).toBe('SelectRow')
    expect(el.props).toMatchObject({ value: 7 })
  })
})
