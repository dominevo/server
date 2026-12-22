/**
 * A `when` row naming a device that no longer exists says so in place and offers
 * Remove and Replace; it marks nothing while the device list has not answered.
 */
import type { AutomationLeaf } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../FieldPicker', async () => {
  const actual = await vi.importActual<typeof import('../FieldPicker')>('../FieldPicker')
  return { ...actual, FieldPicker: () => null, useFieldDescriptor: () => undefined }
})

vi.mock('../EventFields', () => ({
  DeviceBecomesFields: () => null,
  DeviceEventFields: () => null,
  ManualFields: () => null,
  ScheduleFields: () => null,
}))
vi.mock('../SceneFields', () => ({
  DetectionFields: () => null,
  IntervalFields: () => null,
  StationaryFields: () => null,
  StationaryPresentFields: () => null,
}))
vi.mock('../LockPrincipalFields', () => ({ LockPrincipalFields: () => null }))

const missingNow: { ids: readonly number[] } = { ids: [] }

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useMissingDeviceIds: (named: readonly number[]) =>
    named.filter((id) => missingNow.ids.includes(id)),
  ReplaceDeviceDialog: (props: { readonly onPick: (id: number) => void }) => (
    <button type="button" data-testid="pick-21" onClick={() => props.onPick(21)} />
  ),
}))

import { WhenLeafRow } from '../WhenLeafRow'

const BECOMES: AutomationLeaf = {
  kind: 'device-becomes',
  deviceId: 9,
  cap: 'motion',
  fieldPath: 'motion',
  becomes: true,
}
const DETECT: AutomationLeaf = {
  kind: 'detection',
  subjects: [{ macro: 'person' }],
  deviceIds: [9, 4],
}

function mount(leaf: AutomationLeaf) {
  const onChange = vi.fn<(next: AutomationLeaf) => void>()
  const onRemove = vi.fn<() => void>()
  render(
    <WhenLeafRow
      leaf={leaf}
      devices={[]}
      context="trigger"
      underNot={false}
      toneClass=""
      onNegate={null}
      onChange={onChange}
      onRemove={onRemove}
    />,
  )
  return { onChange, onRemove }
}

describe('WhenLeafRow — a device that no longer exists', () => {
  it('shows no marker when the device is not missing', () => {
    missingNow.ids = []
    mount(BECOMES)
    expect(screen.queryByTestId('missing-device')).toBeNull()
  })

  it('marks the row, and Remove takes out a row that names only that device', () => {
    missingNow.ids = [9]
    const { onRemove } = mount(BECOMES)
    expect(screen.getByTestId('missing-device').textContent).toContain('9')
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  it('Remove keeps the other devices of a row that watches several', () => {
    missingNow.ids = [9]
    const { onChange, onRemove } = mount(DETECT)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ deviceIds: [4] }))
    expect(onRemove).not.toHaveBeenCalled()
  })

  it('Replace writes the picked device in place of the missing one', () => {
    missingNow.ids = [9]
    const { onChange } = mount(BECOMES)
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    fireEvent.click(screen.getByTestId('pick-21'))
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'device-becomes', deviceId: 21 }),
    )
  })
})
