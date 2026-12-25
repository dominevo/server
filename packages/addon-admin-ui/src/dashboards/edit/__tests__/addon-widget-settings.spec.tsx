/** The settings of a widget of an addon: the form its schema draws, and nothing it did not ask. */
import type { WidgetMetadataEntry } from '@dominevo/ui-library'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addonWidget, listed } from '../../__fixtures__/addon-widgets'
import { AddonWidgetSettings } from '../AddonWidgetSettings'
import type { WidgetContent } from '../WidgetSettings'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  DeviceValuePicker: (props: { onChange: (picked: { deviceId: number }) => void }) => (
    <button type="button" onClick={() => props.onChange({ deviceId: 102 })}>
      Pick 102
    </button>
  ),
}))

const SCHEMA: NonNullable<WidgetMetadataEntry['configSchema']> = {
  sections: [
    {
      id: 'main',
      title: 'Main',
      fields: [
        { type: 'text', key: 'city', label: 'City' },
        { type: 'boolean', key: 'seconds', label: 'Seconds' },
      ],
    },
  ],
}
const NEEDS_DEVICE = { deviceContext: true, integrationContext: false }

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function open(entry: WidgetMetadataEntry, widget = addonWidget('clock001', [101], { kept: 1 })) {
  const onDone = vi.fn<(change: WidgetContent) => void>()
  render(
    <AddonWidgetSettings
      widget={widget}
      entry={entry}
      name="Clock"
      onDone={onDone}
      onClose={() => undefined}
    />,
  )
  return () => {
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    return onDone.mock.lastCall?.[0]
  }
}

it('stores what was typed, next to what the form does not know', () => {
  const done = open(listed({ configSchema: SCHEMA }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Rome' } })
  expect(done()).toEqual({ config: { kept: 1, city: 'Rome' }, devices: [101] })
})

it('asks for a device only when the widget needs one', () => {
  open(listed({ configSchema: SCHEMA }))
  expect(screen.queryByRole('button', { name: 'Pick 102' })).toBeNull()
  cleanup()
  const done = open(listed({ requires: NEEDS_DEVICE }))
  fireEvent.click(screen.getByRole('button', { name: 'Pick 102' }))
  expect(done()?.devices).toEqual([102])
})

it('says why there are no settings when they cannot be read, and keeps what is stored', () => {
  const broken: WidgetMetadataEntry = Object.assign(listed({ requires: NEEDS_DEVICE }), {
    configSchema: { sections: 'broken' },
  })
  const done = open(broken)
  expect(screen.getByRole('alert').textContent).toContain('settings of this widget cannot be read')
  expect(vi.mocked(console.warn).mock.calls[0]?.join(' ')).toContain('demo/clock')
  expect(done()).toEqual({ config: { kept: 1 }, devices: [101] })
})
