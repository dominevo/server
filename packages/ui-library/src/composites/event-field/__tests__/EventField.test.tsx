// @vitest-environment jsdom
/**
 * The event field: numbered columns device | event | options, the device ⇄ event toggle swaps
 * the order, what is picked has a remove button, and a device with no pick can be cleared.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type ReactNode, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EventOrder } from '../event-field-model'

vi.mock('../../device-value-picker/device-value-panel', () => ({
  DeviceValuePanel: (props: {
    readonly requires?: { readonly caps?: readonly string[] }
    readonly onSelect: (v: { deviceId: number }) => void
  }) => (
    <button
      type="button"
      data-testid="pick-device"
      data-requires={props.requires?.caps?.join(',') ?? ''}
      onClick={() => props.onSelect({ deviceId: 7 })}
    />
  ),
}))

const { EventField } = await import('../event-field')

function Harness({
  withToggle,
  onDevice,
  onRemovePick,
}: {
  readonly withToggle: boolean
  readonly onDevice: (id: number | null) => void
  readonly onRemovePick?: () => void
}): ReactNode {
  const [order, setOrder] = useState<EventOrder>('device-first')
  const [deviceId, setDeviceId] = useState<number | null>(7)
  return (
    <EventField
      deviceId={deviceId}
      onDeviceChange={(id) => {
        setDeviceId(id)
        onDevice(id)
      }}
      deviceLabel="Front doorbell"
      anyDeviceText="Any device"
      events={<p data-testid="events-body">events</p>}
      eventChosen
      options={<p data-testid="options-body">options</p>}
      order={order}
      {...(withToggle ? { onOrderChange: setOrder } : {})}
      {...(onRemovePick === undefined
        ? {}
        : { picks: [{ key: 'a', label: 'Doorbell · Rang', onRemove: onRemovePick }] })}
    />
  )
}

afterEach(cleanup)

describe('EventField', () => {
  it('numbers the columns device, event, options', () => {
    render(<Harness withToggle={false} onDevice={vi.fn()} />)
    const text = screen.getByTestId('event-field').textContent ?? ''
    expect(text).toMatch(/1 · Device/)
    expect(text).toMatch(/2 · Event/)
    expect(text).toMatch(/3 · Options/)
  })

  it('draws no toggle unless the host handles the order', () => {
    render(<Harness withToggle={false} onDevice={vi.fn()} />)
    expect(screen.queryByTestId('event-field-order')).toBeNull()
  })

  it('the toggle puts the event column first', () => {
    render(<Harness withToggle onDevice={vi.fn()} />)
    fireEvent.click(screen.getByTestId('event-field-order-event-first'))
    const text = screen.getByTestId('event-field').textContent ?? ''
    expect(text).toMatch(/1 · Event/)
    expect(text).toMatch(/2 · Device/)
  })

  it('the picked device has a remove button that clears it', () => {
    const onDevice = vi.fn()
    render(<Harness withToggle={false} onDevice={onDevice} />)
    fireEvent.click(screen.getByTestId('event-field-remove'))
    expect(onDevice).toHaveBeenCalledWith(null)
    expect(screen.getByTestId('event-field-selected').textContent).toContain('Any device')
  })

  it('a pick is listed with its own remove button', () => {
    const onRemove = vi.fn()
    render(<Harness withToggle={false} onDevice={vi.fn()} onRemovePick={onRemove} />)
    expect(screen.getByTestId('event-field-pick').textContent).toContain('Doorbell · Rang')
    fireEvent.click(screen.getByRole('button', { name: /remove this event/i }))
    expect(onRemove).toHaveBeenCalled()
  })
})
