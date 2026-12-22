// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MissingDeviceMarker } from '../MissingDeviceMarker'
import { missingDeviceIds, useMissingDeviceIds } from '../missing-devices'

interface FleetQuery {
  data?: readonly { id: number }[]
  isError?: boolean
}
const state: { fleet: FleetQuery } = { fleet: {} }

vi.mock('../../../generated/system-hooks', () => ({
  useDeviceManagerListAll: () => state.fleet,
}))

describe('missingDeviceIds — a device is missing only when the list answered without it', () => {
  it('names nothing while the list has not answered', () => {
    expect(missingDeviceIds(null, [7, 9])).toEqual([])
  })

  it('names the ids the answered list lacks, in the order given, each once', () => {
    expect(missingDeviceIds(new Set([7]), [9, 7, 9, 4])).toEqual([9, 4])
  })

  it('an answered empty list is an answer: every named device is missing', () => {
    expect(missingDeviceIds(new Set(), [3])).toEqual([3])
  })
})

function Probe({ ids }: { ids: readonly number[] }) {
  return <p data-testid="probe">{useMissingDeviceIds(ids).join(',')}</p>
}

describe('useMissingDeviceIds', () => {
  beforeEach(() => {
    state.fleet = {}
  })

  it('marks nothing while the read is in flight', () => {
    render(<Probe ids={[5]} />)
    expect(screen.getByTestId('probe').textContent).toBe('')
  })

  it('marks nothing when the read failed', () => {
    state.fleet = { isError: true }
    render(<Probe ids={[5]} />)
    expect(screen.getByTestId('probe').textContent).toBe('')
  })

  it('marks nothing when the read failed after an earlier answer', () => {
    state.fleet = { data: [{ id: 1 }], isError: true }
    render(<Probe ids={[5]} />)
    expect(screen.getByTestId('probe').textContent).toBe('')
  })

  it('marks the device the answered list lacks, and only that one', () => {
    state.fleet = { data: [{ id: 1 }, { id: 2 }] }
    render(<Probe ids={[1, 5]} />)
    expect(screen.getByTestId('probe').textContent).toBe('5')
  })
})

describe('MissingDeviceMarker', () => {
  it('says the device is gone and offers Replace and Remove', () => {
    const onReplace = vi.fn()
    const onRemove = vi.fn()
    render(<MissingDeviceMarker deviceId={999} onReplace={onReplace} onRemove={onRemove} />)
    expect(screen.getByTestId('missing-device').textContent).toContain(
      'Device #999 no longer exists',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onReplace).toHaveBeenCalledTimes(1)
    expect(onRemove).toHaveBeenCalledTimes(1)
  })
})
