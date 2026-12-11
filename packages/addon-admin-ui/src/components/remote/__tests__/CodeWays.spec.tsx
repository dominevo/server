/** The other ways to give a key a code: Learn needs a transmitter that learns, the library needs a transmitter. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'

let info: { learn: boolean } | undefined
const learn = vi.fn(async (_input: unknown) => ({
  native: null,
  timings: [900, -900],
  carrierHz: 36000,
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useIrTransmitterGetInfo: () => ({ data: info }),
  useIrTransmitterLearn: () => ({ mutateAsync: learn, isPending: false }),
}))

import { CodeWays } from '../CodeWays'

function mount(transmitterId: number | null) {
  const props = { onLibrary: vi.fn(), onOther: vi.fn(), onLearned: vi.fn() }
  render(<CodeWays transmitterId={transmitterId} {...props} />)
  return props
}

beforeEach(() => {
  info = { learn: true }
  learn.mockClear()
})

describe('CodeWays', () => {
  it('hides Learn when the transmitter cannot learn', () => {
    info = { learn: false }
    mount(7)
    expect(screen.queryByTestId('way-learn')).toBeNull()
    expect(screen.getByTestId('way-library')).toBeTruthy()
    expect(screen.getByTestId('way-other')).toBeTruthy()
  })

  it('hides Learn while the transmitter has not answered', () => {
    info = undefined
    mount(7)
    expect(screen.queryByTestId('way-learn')).toBeNull()
  })

  it('disables the library, and says why, until a transmitter is picked', () => {
    const props = mount(null)
    const way = screen.getByTestId('way-library') as HTMLButtonElement
    expect(way.disabled).toBe(true)
    expect(screen.getByText(/Pick a default transmitter first/)).toBeTruthy()
    fireEvent.click(way)
    expect(props.onLibrary).not.toHaveBeenCalled()
  })

  it('opens the library and the other-command picker', () => {
    const props = mount(7)
    fireEvent.click(screen.getByTestId('way-library'))
    fireEvent.click(screen.getByTestId('way-other'))
    expect(props.onLibrary).toHaveBeenCalledTimes(1)
    expect(props.onOther).toHaveBeenCalledTimes(1)
  })

  it('Learn hands over the learned code as a binding through that transmitter', async () => {
    const props = mount(7)
    fireEvent.click(screen.getByTestId('way-learn'))
    await waitFor(() => expect(props.onLearned).toHaveBeenCalledTimes(1))
    expect(learn).toHaveBeenCalledWith({ deviceId: 7 })
    expect(props.onLearned.mock.calls[0]?.[0].action).toMatchObject({
      deviceId: 7,
      cap: 'ir-transmitter',
      method: 'send',
      args: { timings: [900, -900] },
    })
  })

  it('says so when learning fails', async () => {
    learn.mockRejectedValueOnce(new Error('timed out'))
    mount(7)
    fireEvent.click(screen.getByTestId('way-learn'))
    expect((await screen.findByTestId('way-learn-error')).textContent).toBe('timed out')
  })
})
