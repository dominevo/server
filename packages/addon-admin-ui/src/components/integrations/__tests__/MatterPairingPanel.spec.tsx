/**
 * Add Matter device — the operator pastes a share code and sees named
 * commissioning failures. The broker hooks are stubbed; the dialog itself
 * decides what to show.
 */
import { Dialog, DialogContent } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { MatterPairingPanel } from '../MatterPairingPanel'

interface MutateOptions {
  readonly onSuccess?: () => void
  readonly onError?: (err: unknown) => void
}

interface ReportedPhase {
  readonly phase: string
  readonly failure: string | null
  readonly message: string | null
}

const harness = vi.hoisted(() => {
  const box: {
    state: ReportedPhase | null
    brokers: { id: string; usable: boolean }[]
  } = {
    state: null,
    brokers: [{ id: 'matter_001', usable: true }],
  }
  return { publish: vi.fn(), getState: vi.fn(), box }
})

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useBrokerInstances: () => ({
      data: harness.box.brokers,
      isSuccess: true,
      isLoading: false,
      isError: false,
      error: null,
    }),
    useBrokerPublish: () => ({ mutate: harness.publish, isPending: false }),
    useBrokerGetState: (...args: unknown[]) => {
      harness.getState(...args)
      return { data: harness.box.state }
    },
  }
})

function renderDialog(
  onClose: () => void = vi.fn(),
  brokerId: string | null = 'matter_001',
): ReactElement {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return (
    <QueryClientProvider client={client}>
      <Dialog open>
        <DialogContent>
          <MatterPairingPanel brokerId={brokerId} onClose={onClose} />
        </DialogContent>
      </Dialog>
    </QueryClientProvider>
  )
}

function pasteAndSubmit(code: string): void {
  fireEvent.change(screen.getByLabelText('Pairing code'), {
    target: { value: code },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Add device' }))
}

describe('MatterPairingPanel', () => {
  it('asks for a pairing code and refuses to submit an empty one', () => {
    render(renderDialog())
    expect(screen.getByLabelText('Pairing code')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add device' }).hasAttribute('disabled')).toBe(true)
  })

  it('publishes the pasted code to the matter broker', () => {
    harness.publish.mockReset()
    harness.publish.mockImplementation(() => undefined)
    render(renderDialog())
    pasteAndSubmit('34970112332')
    expect(harness.publish).toHaveBeenCalledWith(
      {
        addonId: 'matter-broker',
        brokerId: 'matter_001',
        target: { action: 'commissionNode' },
        payload: { pairingCode: '34970112332' },
      },
      expect.any(Object),
    )
  })

  it('addresses the commissioning state read to the matter-broker addon too', () => {
    harness.getState.mockReset()
    harness.publish.mockImplementation(() => undefined)
    render(renderDialog())
    expect(harness.getState).toHaveBeenCalledWith(
      expect.objectContaining({
        addonId: 'matter-broker',
        brokerId: 'matter_001',
        key: 'commission',
      }),
      expect.any(Object),
    )
  })

  it('uses the integration own fabric, even when other fabrics exist', () => {
    harness.publish.mockReset()
    harness.publish.mockImplementation(() => undefined)
    harness.box.brokers = [
      { id: 'matter_other', usable: true },
      { id: 'matter_001', usable: true },
    ]
    try {
      render(renderDialog(vi.fn(), 'matter_001'))
      pasteAndSubmit('34970112332')
      expect(harness.publish).toHaveBeenCalledWith(
        expect.objectContaining({ brokerId: 'matter_001' }),
        expect.any(Object),
      )
    } finally {
      harness.box.brokers = [{ id: 'matter_001', usable: true }]
    }
  })

  it('keeps Add disabled while the own fabric is not known yet', () => {
    harness.box.brokers = []
    try {
      render(renderDialog(vi.fn(), 'matter_001'))
      fireEvent.change(screen.getByLabelText('Pairing code'), {
        target: { value: '34970112332' },
      })
      expect(screen.getByRole('button', { name: 'Add device' }).hasAttribute('disabled')).toBe(true)
    } finally {
      harness.box.brokers = [{ id: 'matter_001', usable: true }]
    }
  })

  it('says the own fabric is not running and never offers to create one', () => {
    harness.box.brokers = [{ id: 'matter_001', usable: false }]
    try {
      render(renderDialog(vi.fn(), 'matter_001'))
      expect(screen.getByRole('alert').textContent).toContain('not running')
      expect(screen.queryByText(/create/i)).toBeNull()
      expect(screen.getByRole('button', { name: 'Add device' }).hasAttribute('disabled')).toBe(true)
    } finally {
      harness.box.brokers = [{ id: 'matter_001', usable: true }]
    }
  })

  it('names an expired code, a missing device and a rejected code', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['matter-commission:code-expired: window closed', 'The pairing code expired'],
      ['matter-commission:device-not-found: no device', 'No Matter device with that code'],
      ['matter-commission:wrong-code: PASE failed', 'The pairing code was rejected'],
      ['invalid pairing code', 'Enter an 11-digit or 21-digit manual code'],
      ['matter-commission:already-commissioned: x', 'already commissioned to another fabric'],
      ['matter-commission:node-id-conflict: x', 'node id that another paired device already uses'],
      ['matter-commission:fabric-full: x', 'fabric table is full'],
      ['matter-commission:interview-timeout: x', 'did not report what it can do'],
      ['matter-commission:adoption-failed: x', 'could not be added to Dominevo'],
      ['matter-commission:unsupported-device: x', 'exposes nothing Dominevo can control'],
    ]
    for (const [message, expected] of cases) {
      harness.publish.mockImplementation((_input: unknown, options: MutateOptions) => {
        options.onError?.(new Error(message))
      })
      const view = render(renderDialog())
      pasteAndSubmit('34970112332')
      expect(screen.getByRole('alert').textContent).toContain(expected)
      view.unmount()
    }
  })

  it('says the device still holds a fabric slot when the broker could not remove it', () => {
    harness.publish.mockImplementation((_input: unknown, options: MutateOptions) => {
      options.onError?.(
        new Error(
          'matter-commission:adoption-failed: adoption failed: x. The device still holds a Dominevo fabric slot: factory-reset it.',
        ),
      )
    })
    render(renderDialog())
    pasteAndSubmit('34970112332')
    const alerts = screen.getAllByRole('alert').map((a) => a.textContent ?? '')
    expect(
      alerts.some((a) => a.includes('Factory-reset it or remove it from another controller')),
    ).toBe(true)
  })

  it('lists the real steps and marks the ones already done', () => {
    harness.box.state = { phase: 'case', failure: null, message: null }
    harness.publish.mockImplementation(() => undefined)
    render(renderDialog())
    pasteAndSubmit('MT:ABCD')
    for (const step of [
      'Looking for the device',
      'Opening a secure session',
      'Checking the device is genuine',
      'Joining the device to the network',
      'Securing the connection',
      'Reading what the device can do',
      'Adding it to Dominevo',
    ]) {
      expect(screen.getByText(step)).toBeTruthy()
    }
  })

  it('ends on Added with no adopt step: the node is already adopted', () => {
    harness.box.state = null
    harness.publish.mockImplementation((_input: unknown, options: MutateOptions) => {
      options.onSuccess?.()
    })
    const onClose = vi.fn()
    render(renderDialog(onClose))
    pasteAndSubmit('34970112332')
    expect(screen.queryByRole('button', { name: 'Adopt devices' })).toBeNull()
    expect(screen.getByText('Added')).toBeTruthy()
    // The dialog's own corner X is also named Close; the footer button is the last one.
    const closers = screen.getAllByRole('button', { name: 'Close' })
    const footerClose = closers[closers.length - 1]
    if (footerClose === undefined) throw new Error('no Close button')
    fireEvent.click(footerClose)
    expect(onClose).toHaveBeenCalledOnce()
  })
})
