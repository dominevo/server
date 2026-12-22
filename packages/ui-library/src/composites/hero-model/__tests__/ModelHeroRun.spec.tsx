import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEST_LABELS, buildModel, WASHER_SLICES } from './fixtures'

const NOW = 1_700_000_000_000
const SLICES = {
  ...WASHER_SLICES,
  'power-source': { switchOn: true, offSeconds: 20, lastFetchedAt: NOW },
}
const CAPS = ['running-state', 'power-meter', 'power-source']

const mocks = vi.hoisted(() => ({
  restart: vi.fn(),
  powerOff: vi.fn(),
  confirm: vi.fn(),
  alert: vi.fn(),
}))

vi.mock('../../../generated/system-hooks', () => ({
  useHeroLayoutGetHeroModel: () => ({
    status: 'success',
    data: buildModel('washer', CAPS, SLICES),
    refetch: async () => undefined,
  }),
  useDeviceManagerGetBindings: () => ({
    status: 'success',
    data: { entries: CAPS.map((capName) => ({ capName, providerNodeId: 'hub' })) },
  }),
}))
vi.mock('../card-display-subject', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../card-display-subject')>()),
  CardDisplaySubjectProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../use-hero-live-refresh', () => ({ useHeroLiveRefresh: () => undefined }))
vi.mock('../../../contexts/system-context', () => ({
  useTrpcClient: () => ({
    powerSource: {
      forceRestart: { mutate: mocks.restart },
      powerOff: { mutate: mocks.powerOff },
    },
  }),
}))
vi.mock('../../confirm-dialog', () => ({
  useConfirm: () => mocks.confirm,
  useAlertIfAvailable: () => mocks.alert,
}))

import { ModelHero } from '../ModelHero'

function pressPowerAction(id: string): void {
  render(
    <ModelHero deviceId={7} canActuate lang="en" labels={TEST_LABELS} fallback={<p>fallback</p>} />,
  )
  fireEvent.click(screen.getByTestId('hero-utility-power-supply'))
  fireEvent.click(screen.getByTestId(`hero-utility-action-power-supply.${id}`))
}

describe('ModelHero: what a command says back', () => {
  beforeEach(() => {
    mocks.confirm.mockResolvedValue(true)
    mocks.alert.mockResolvedValue(undefined)
  })
  afterEach(() => {
    cleanup()
    for (const m of Object.values(mocks)) m.mockReset()
  })

  it('shows the cap refusal in the alert: the command was answered, not carried out', async () => {
    mocks.restart.mockResolvedValue({
      accepted: false,
      reason: 'switch-offline',
      message: 'The switch Wall plug is offline',
    })
    pressPowerAction('restart')
    await vi.waitFor(() => expect(mocks.alert).toHaveBeenCalledOnce())
    expect(mocks.alert.mock.calls[0]?.[0]).toMatchObject({
      title: TEST_LABELS.callFailed,
      message: 'The switch Wall plug is offline',
      variant: 'danger',
    })
  })

  it('stays silent for an accepted command', async () => {
    mocks.restart.mockResolvedValue({ accepted: true })
    pressPowerAction('restart')
    await vi.waitFor(() => expect(mocks.restart).toHaveBeenCalledOnce())
    await Promise.resolve()
    expect(mocks.alert).not.toHaveBeenCalled()
  })

  it('shows an error thrown by the confirmation step, and sends nothing', async () => {
    mocks.confirm.mockRejectedValue(new Error('the dialog could not open'))
    pressPowerAction('off')
    await vi.waitFor(() => expect(mocks.alert).toHaveBeenCalledOnce())
    expect(mocks.alert.mock.calls[0]?.[0]).toMatchObject({
      message: 'the dialog could not open',
    })
    expect(mocks.powerOff).not.toHaveBeenCalled()
  })
})
