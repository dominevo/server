/// <reference types="@testing-library/jest-dom" />
/** The recording column: active, inactive and unknown (null) read as three different things. */
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RecordingCell } from '../assignments/RecordingCell'
import { recordingView } from '../assignments/recording-status'

expect.extend(jestDomMatchers)

describe('recordingView', () => {
  it('null and undefined are unknown, never inactive', () => {
    expect(recordingView(null)).toEqual({ kind: 'unknown' })
    expect(recordingView(undefined)).toEqual({ kind: 'unknown' })
  })

  it('active and inactive keep the mode and the bytes', () => {
    expect(recordingView({ mode: 'continuous', active: true, storageBytes: 10 })).toEqual({
      kind: 'active',
      mode: 'continuous',
      storageBytes: 10,
    })
    expect(recordingView({ mode: 'events', active: false, storageBytes: 0 }).kind).toBe('inactive')
  })
})

describe('RecordingCell', () => {
  it('active: says Recording with the mode and the size', () => {
    render(<RecordingCell recording={{ mode: 'continuous', active: true, storageBytes: 2048 }} />)
    const cell = screen.getByTestId('recording-cell-active')
    expect(cell).toHaveTextContent('Recording')
    expect(cell).toHaveTextContent('Continuous')
    expect(cell).toHaveTextContent('2')
  })

  it('inactive: says Not recording, not a dash', () => {
    render(<RecordingCell recording={{ mode: 'events', active: false, storageBytes: 0 }} />)
    expect(screen.getByTestId('recording-cell-inactive')).toHaveTextContent('Not recording')
  })

  it('null: a dash, no state and no size', () => {
    render(<RecordingCell recording={null} />)
    const cell = screen.getByTestId('recording-cell-unknown')
    expect(cell).toHaveTextContent('—')
    expect(screen.queryByText(/recording/i)).not.toBeInTheDocument()
  })
})
