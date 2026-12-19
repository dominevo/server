/** Learn in sequence: one missing key at a time, each learned code bound through the transmitter. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'

let info: { learn: boolean } | undefined
let pending = false
const learn = vi.fn(async (_input: unknown) => ({
  native: null,
  timings: [900, -900],
  carrierHz: 36000,
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useIrTransmitterGetInfo: () => ({ data: info }),
  useIrTransmitterLearn: () => ({ mutateAsync: learn, isPending: pending }),
}))

import { LearnSequence } from '../LearnSequence'

const STEPS = [
  { role: 'menu', label: 'Menu' },
  { role: 'guide', label: 'Guide' },
]

function mount() {
  const props = { onBind: vi.fn(), onBack: vi.fn() }
  render(
    <LearnSequence steps={STEPS} transmitterId={7} onBind={props.onBind} onBack={props.onBack} />,
  )
  return props
}

beforeEach(() => {
  info = { learn: true }
  pending = false
  learn.mockClear()
})

describe('LearnSequence', () => {
  it('cannot go back while a key is being learned', () => {
    pending = true
    mount()
    expect((screen.getByTestId('sequence-back') as HTMLButtonElement).disabled).toBe(true)
  })

  it('binds nothing when the learn answers after the screen is gone', async () => {
    let answer: (value: { native: null; timings: number[]; carrierHz: number }) => void = () =>
      undefined
    learn.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const props = mount()
    fireEvent.click(screen.getByTestId('sequence-learn'))
    cleanup()
    answer({ native: null, timings: [900, -900], carrierHz: 36000 })
    await Promise.resolve()
    await Promise.resolve()
    expect(props.onBind).not.toHaveBeenCalled()
  })

  it('learns each key in turn, binds it and ends on a summary', async () => {
    const props = mount()
    expect(screen.getByText('Key 1 of 2')).toBeTruthy()
    fireEvent.click(screen.getByTestId('sequence-learn'))
    await waitFor(() => expect(props.onBind).toHaveBeenCalledTimes(1))
    expect(props.onBind.mock.calls[0]?.[0]).toBe('menu')
    expect(props.onBind.mock.calls[0]?.[1].action).toMatchObject({
      deviceId: 7,
      method: 'send',
    })
    await waitFor(() => expect(screen.getByText('Key 2 of 2')).toBeTruthy())
    fireEvent.click(screen.getByTestId('sequence-skip'))
    expect(screen.getByTestId('sequence-finish')).toBeTruthy()
    expect(screen.getAllByText(/1 key learned/).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByTestId('sequence-finish'))
    expect(props.onBack).toHaveBeenCalledTimes(1)
  })

  it('stays on the key and says why when learning fails', async () => {
    learn.mockRejectedValueOnce(new Error('timed out'))
    const props = mount()
    fireEvent.click(screen.getByTestId('sequence-learn'))
    await waitFor(() => expect(screen.getByTestId('sequence-error').textContent).toBe('timed out'))
    expect(props.onBind).not.toHaveBeenCalled()
    expect(screen.getByText('Key 1 of 2')).toBeTruthy()
  })

  it('cannot learn on a transmitter that does not', () => {
    info = { learn: false }
    mount()
    expect((screen.getByTestId('sequence-learn') as HTMLButtonElement).disabled).toBe(true)
  })
})
