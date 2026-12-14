/** planning#1234: the "becomes" row rebuilds its leaf on every edit; a principal filter must survive only where the schema accepts it. */
import type { DeviceBecomesLeaf } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../FieldPicker', () => ({
  PickerLabel: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  useFieldDescriptor: () => undefined,
  FieldPicker: ({
    onChange,
  }: {
    onChange: (next: { deviceId: number; cap: string; fieldPath: string }) => void
  }) => (
    <>
      <button
        data-testid="pick-switch"
        onClick={() => onChange({ deviceId: 4, cap: 'switch', fieldPath: 'on' })}
      />
      <button
        data-testid="pick-lock-battery"
        onClick={() => onChange({ deviceId: 4, cap: 'lock-control', fieldPath: 'battery' })}
      />
    </>
  ),
}))
vi.mock('../HoldFields', () => ({
  HoldFields: ({ onChange }: { onChange: (next: { ms: number; mode: 'held' }) => void }) => (
    <button data-testid="add-hold" onClick={() => onChange({ ms: 5000, mode: 'held' })} />
  ),
}))

import { buildBecomesLeaf, DeviceBecomesFields } from '../EventFields'

const WITH_PRINCIPAL: DeviceBecomesLeaf = {
  kind: 'device-becomes',
  deviceId: 4,
  cap: 'lock-control',
  fieldPath: 'state',
  operator: 'gt',
  value: 3,
  principal: { methods: ['pin'] },
}

function renderRow(): DeviceBecomesLeaf[] {
  const changes: DeviceBecomesLeaf[] = []
  render(
    <DeviceBecomesFields leaf={WITH_PRINCIPAL} devices={[]} onChange={(n) => changes.push(n)} />,
  )
  return changes
}

describe('a becomes row over a lock', () => {
  it('a threshold edit keeps the principal', () => {
    const changes = renderRow()
    fireEvent.change(screen.getAllByRole('spinbutton')[0] as HTMLElement, {
      target: { value: '7' },
    })
    expect(changes).toHaveLength(1)
    expect(changes[0]?.value).toBe(7)
    expect(changes[0]?.principal).toEqual({ methods: ['pin'] })
  })

  it('switching to a non-lock cap drops it', () => {
    const changes = renderRow()
    fireEvent.click(screen.getByTestId('pick-switch'))
    expect(changes[0]?.cap).toBe('switch')
    expect(changes[0]).not.toHaveProperty('principal')
  })

  it('switching to another lock field (not `state`) drops it', () => {
    const changes = renderRow()
    fireEvent.click(screen.getByTestId('pick-lock-battery'))
    expect(changes[0]).not.toHaveProperty('principal')
  })

  it('adding a hold drops it', () => {
    const changes = renderRow()
    fireEvent.click(screen.getByTestId('add-hold'))
    expect(changes[0]?.for).toEqual({ ms: 5000, mode: 'held' })
    expect(changes[0]).not.toHaveProperty('principal')
  })
})

describe('buildBecomesLeaf', () => {
  it('keeps a principal on a lock state field with no hold', () => {
    const leaf = buildBecomesLeaf(
      { deviceId: 4, cap: 'lock-control', fieldPath: 'state' },
      { principal: { users: [{ name: 'Alice' }] } },
    )
    expect(leaf.principal).toEqual({ users: [{ name: 'Alice' }] })
  })
})
