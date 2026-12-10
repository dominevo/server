/**
 * The audio row: a new one holds no camera and says so, only hearing cameras are
 * asked for, and what it builds is what the recipe schema accepts.
 */
import { type AudioLeaf, AutomationWhenSchema } from '@dominevo/types'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import '../../../../i18n/index'

interface PickerProbe {
  readonly value: { readonly deviceId: number } | null
  readonly requires?: { readonly caps?: readonly string[] }
  readonly fixedTypes?: readonly string[]
  readonly onChange: (picked: { readonly deviceId: number } | null) => void
}

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    DeviceValuePicker: (p: PickerProbe) => (
      <button
        type="button"
        data-testid="audio-camera"
        data-value={p.value === null ? '' : String(p.value.deviceId)}
        data-requires={p.requires?.caps?.join(',') ?? ''}
        data-types={p.fixedTypes?.join(',') ?? ''}
        onClick={() => p.onChange({ deviceId: 101 })}
      />
    ),
  }
})

import { AudioFields } from '../AudioFields'
import { newLeaf } from '../recipe-parts'

function seed(): AudioLeaf {
  const leaf = newLeaf('audio')
  if (leaf.kind !== 'audio') throw new Error('expected an audio row')
  return leaf
}

function Harness({
  initial,
  onLeaf,
}: {
  readonly initial: AudioLeaf
  readonly onLeaf: (leaf: AudioLeaf) => void
}) {
  const [leaf, setLeaf] = useState<AudioLeaf>(initial)
  return (
    <AudioFields
      leaf={leaf}
      onChange={(next) => {
        setLeaf(next)
        onLeaf(next)
      }}
    />
  )
}

function chip(name: RegExp): HTMLElement {
  return within(screen.getByTestId('audio-labels')).getByRole('button', { name })
}

describe('the audio row', () => {
  it('starts with no camera, says so, and cannot be saved until one is picked', () => {
    let last: AudioLeaf = seed()
    render(<Harness initial={seed()} onLeaf={(l) => (last = l)} />)
    const picker = screen.getByTestId('audio-camera')
    expect(picker.getAttribute('data-value')).toBe('')
    expect(screen.getByTestId('audio-camera-missing')).toBeTruthy()
    expect(AutomationWhenSchema.safeParse(last).success).toBe(false)

    fireEvent.click(picker)
    expect(last.deviceId).toBe(101)
    expect(screen.queryByTestId('audio-camera-missing')).toBeNull()
    expect(AutomationWhenSchema.safeParse(last).success).toBe(true)
  })

  it('asks only for cameras whose audio analysis is bound', () => {
    render(<Harness initial={seed()} onLeaf={() => undefined} />)
    const picker = screen.getByTestId('audio-camera')
    expect(picker.getAttribute('data-requires')).toBe('audio-analysis')
    expect(picker.getAttribute('data-types')).toBe('camera')
  })

  it('shows the minimum score only while a label is asked, and drops it with the last one', () => {
    let last: AudioLeaf = { kind: 'audio', deviceId: 101, labels: ['alarm'], minScore: 0.6 }
    render(<Harness initial={last} onLeaf={(l) => (last = l)} />)
    expect(screen.getByTestId('audio-min-score')).toBeTruthy()

    fireEvent.click(chip(/Alarm/))
    expect(screen.queryByTestId('audio-min-score')).toBeNull()
    expect(last).toEqual({ kind: 'audio', deviceId: 101 })
  })

  it('an emptied row says why it cannot be saved, and loud noise alone makes it valid', () => {
    let last: AudioLeaf = { kind: 'audio', deviceId: 101, labels: ['alarm'] }
    render(<Harness initial={last} onLeaf={(l) => (last = l)} />)
    expect(screen.queryByTestId('audio-match-empty')).toBeNull()

    fireEvent.click(chip(/Alarm/))
    expect(screen.getByTestId('audio-match-empty')).toBeTruthy()
    expect(AutomationWhenSchema.safeParse(last).success).toBe(false)

    fireEvent.click(screen.getByTestId('audio-loud'))
    expect(screen.queryByTestId('audio-match-empty')).toBeNull()
    expect(last).toEqual({ kind: 'audio', deviceId: 101, loudDbfs: -20 })
    expect(AutomationWhenSchema.safeParse(last).success).toBe(true)

    fireEvent.change(screen.getByTestId('audio-loud-dbfs'), { target: { value: '-35' } })
    expect(last.loudDbfs).toBe(-35)
  })
})
