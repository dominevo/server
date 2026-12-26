/**
 * Moving a garage, a gate or a door asks first (planning#1422): the position and tilt sliders of
 * the card as its buttons do. A blind moves at once.
 */

import { DeviceFeature, DeviceRole } from '@dominevo/types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildModel, TEST_LABELS } from './fixtures'

const mocks = vi.hoisted(() => ({
  role: null as string | null,
  position: vi.fn(),
  tilt: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock('../../../generated/system-hooks', () => ({
  useHeroLayoutGetHeroModel: () => ({
    status: 'success',
    data: buildModel(
      'cover',
      ['cover'],
      { cover: { state: 'open', position: 40, tiltPosition: 30, lastChangedAt: 0 } },
      true,
      [DeviceFeature.CoverPositionable, DeviceFeature.CoverTilt],
      mocks.role,
    ),
    refetch: async () => undefined,
  }),
  useDeviceManagerGetBindings: () => ({
    status: 'success',
    data: { entries: [{ capName: 'cover', providerNodeId: 'hub' }] },
  }),
}))
vi.mock('../card-display-subject', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../card-display-subject')>()),
  CardDisplaySubjectProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../use-hero-live-refresh', () => ({ useHeroLiveRefresh: () => undefined }))
vi.mock('../../../contexts/system-context', () => ({
  useTrpcClient: () => ({
    cover: {
      setPosition: { mutate: mocks.position },
      setTiltPosition: { mutate: mocks.tilt },
    },
  }),
}))
vi.mock('../../confirm-dialog', () => ({
  useConfirm: () => mocks.confirm,
  useAlertIfAvailable: () => undefined,
}))

import { ModelHero } from '../ModelHero'

const SLIDERS = [
  ['Position', 40, () => mocks.position, 'position'],
  ['Tilt', 30, () => mocks.tilt, 'tiltPosition'],
] as const

async function release(name: string): Promise<void> {
  const slider = screen.getByRole('slider', { name })
  await act(async () => {
    fireEvent.change(slider, { target: { value: '80' } })
    fireEvent.pointerUp(slider)
  })
}
const shown = (name: string): number =>
  Number(screen.getByRole('slider', { name }).getAttribute('value'))

describe('ModelHero: a slider that asks before it moves', () => {
  beforeEach(() => {
    mocks.role = DeviceRole.CoverGarage
    render(
      <ModelHero deviceId={7} canActuate lang="en" labels={TEST_LABELS} fallback={<p>none</p>} />,
    )
  })
  afterEach(() => {
    cleanup()
    for (const m of [mocks.position, mocks.tilt, mocks.confirm]) m.mockReset()
  })

  it.each(
    SLIDERS,
  )('%s: a refusal sends nothing and the real value is back', async (name, real, call) => {
    mocks.confirm.mockResolvedValue(false)
    await release(name)
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.confirm.mock.calls[0]?.[0]).toMatchObject({
      title: `Device: ${name} 80%?`,
      confirmLabel: 'Set',
    })
    expect(call()).not.toHaveBeenCalled()
    expect(shown(name)).toBe(real)
  })

  it.each(SLIDERS)('%s: a yes sends the value once', async (name, _real, call, arg) => {
    mocks.confirm.mockResolvedValue(true)
    await release(name)
    expect(call()).toHaveBeenCalledOnce()
    expect(call().mock.calls[0]?.[0]).toMatchObject({ [arg]: 80 })
  })

  it('a blind moves without a question', async () => {
    cleanup()
    mocks.role = null
    render(
      <ModelHero deviceId={7} canActuate lang="en" labels={TEST_LABELS} fallback={<p>none</p>} />,
    )
    await release('Position')
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.position).toHaveBeenCalledOnce()
  })
})
