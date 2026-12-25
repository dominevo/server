/** The settings of a chart: its reading belongs to its device. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { type WidgetChange, WidgetSettings } from '../WidgetSettings'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useDeviceSeriesList: () => ({ list: { status: 'ok', data: [] } }),
  DeviceValuePicker: (props: { onChange: (picked: { deviceId: number }) => void }) => (
    <>
      {[101, 102].map((deviceId) => (
        <button key={deviceId} type="button" onClick={() => props.onChange({ deviceId })}>
          {`Pick ${deviceId}`}
        </button>
      ))}
    </>
  ),
}))

afterEach(cleanup)

function settle(picked: string): WidgetChange | undefined {
  const onDone = vi.fn<(change: WidgetChange) => void>()
  render(
    <WidgetSettings
      widget={widget('chart001', 'sensor-chart', [101], { series: 'humidity' })}
      name="Kitchen"
      size={{ w: 4, h: 1 }}
      columns={12}
      isAdmin
      onDone={onDone}
      onClose={() => undefined}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: picked }))
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  return onDone.mock.lastCall?.[0]
}

it('forgets the reading when the device changes', () => {
  const change = settle('Pick 102')
  expect(change?.devices).toEqual([102])
  expect(change?.config).toEqual({})
})

it('keeps the reading when the same device is picked again', () => {
  expect(settle('Pick 101')).toMatchObject({ devices: [101], config: { series: 'humidity' } })
})
