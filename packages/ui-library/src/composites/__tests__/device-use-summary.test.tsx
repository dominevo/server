// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmDialogProvider, useConfirm } from '../confirm-dialog'
import { DeviceUseSummary } from '../device-use-summary'

interface UseQuery {
  isLoading: boolean
  data?: unknown
}

const state: { use: UseQuery } = { use: { isLoading: true } }

vi.mock('../../generated/system-hooks', () => ({
  useDeviceManagerGetDeviceUse: () => state.use,
  useAddonsList: () => ({
    data: [{ manifest: { id: 'automation-engine', name: 'Automations' } }],
  }),
}))

function Trigger() {
  const confirm = useConfirm()
  return (
    <button
      type="button"
      onClick={() =>
        void confirm({
          title: 'Delete?',
          message: 'm',
          confirmLabel: 'Do it',
          variant: 'danger',
          renderBody: (gate) => <DeviceUseSummary deviceId={7} gate={gate} />,
        })
      }
    >
      open
    </button>
  )
}

async function open(): Promise<HTMLButtonElement> {
  render(
    <ConfirmDialogProvider>
      <Trigger />
    </ConfirmDialogProvider>,
  )
  fireEvent.click(screen.getByText('open'))
  const btn = (await screen.findByText('Do it')).closest('button')
  if (btn === null) throw new Error('no confirm button')
  return btn
}

const ref = (effect: string, label: string, owner = 'automation-engine') => ({
  kind: 'automation',
  owner,
  refId: label,
  label,
  effect,
})

describe('DeviceUseSummary', () => {
  beforeEach(() => {
    state.use = { isLoading: true }
  })

  it('shows a loading state and keeps the confirm disabled', async () => {
    const btn = await open()
    expect(screen.getByTestId('device-use-loading')).toBeTruthy()
    expect(btn.disabled).toBe(true)
  })

  it('groups references by effect with the addon name, confirm enabled', async () => {
    state.use = {
      isLoading: false,
      data: {
        references: [
          ref('deleted-with-device', 'Porch light'),
          ref('rewritten', 'Night scene'),
          ref('dropped', 'Old link'),
          ref('kept', 'Evening schedule'),
        ],
        providers: [{ addonId: 'automation-engine', read: 'ok', error: null }],
      },
    }
    const btn = await open()
    expect(screen.getByTestId('device-use-deleted-with-device').textContent).toContain(
      'Porch light',
    )
    expect(screen.getByTestId('device-use-deleted-with-device').textContent).toContain(
      'Automations',
    )
    expect(screen.getByTestId('device-use-rewritten').textContent).toContain('Night scene')
    expect(screen.getByTestId('device-use-dropped').textContent).toContain('Old link')
    const kept = screen.getByTestId('device-use-kept')
    expect(kept.textContent).toContain('Evening schedule')
    expect(kept.textContent).toContain('Stays, marked as missing')
    expect(screen.queryByTestId('device-use-unchecked')).toBeNull()
    expect(btn.disabled).toBe(false)
  })

  it('names a provider that could not be read, never "no uses"', async () => {
    state.use = {
      isLoading: false,
      data: {
        references: [],
        providers: [{ addonId: 'automation-engine', read: 'failed', error: 'timeout' }],
      },
    }
    await open()
    expect(screen.getByTestId('device-use-unchecked').textContent).toContain(
      "Couldn't check Automations",
    )
    expect(screen.queryByText('Nothing else uses this device.')).toBeNull()
  })

  it('a blocks-delete reference disables the confirm', async () => {
    state.use = {
      isLoading: false,
      data: {
        references: [ref('blocks-delete', 'Garage export')],
        providers: [{ addonId: 'automation-engine', read: 'ok', error: null }],
      },
    }
    const btn = await open()
    expect(screen.getByTestId('device-use-blocks-delete').textContent).toContain('Garage export')
    expect(btn.disabled).toBe(true)
  })

  it('a failed query warns that the uses are unknown and still allows the delete', async () => {
    state.use = { isLoading: false, data: undefined }
    const btn = await open()
    expect(screen.getByTestId('device-use-failed').textContent).toContain('unknown')
    expect(btn.disabled).toBe(false)
  })
})
