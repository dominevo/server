// @vitest-environment jsdom
/**
 * A supply command the cap REFUSES resolves (`{ accepted: false, message }`): the
 * card's reason line must say why, as it does for a thrown error.
 */
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const status = vi.hoisted(() => ({
  online: true,
  lastChangedAt: 1,
  answer: { accepted: true } as unknown,
}))

type MutateOptions = { onSuccess?: (answer: unknown) => void; onSettled?: () => void }
const answering = () => ({
  mutate: (_input: unknown, options: MutateOptions) => {
    options.onSuccess?.(status.answer)
    options.onSettled?.()
  },
})

vi.mock('../../../../contexts/system-context', () => ({
  useTrpcClient: () => ({}),
  useOptionalSystem: () => null,
}))

vi.mock('../../../../hooks/use-device-proxy', () => ({
  useDeviceProxy: () => ({
    state: {
      deviceStatus: { online: status.online, lastChangedAt: status.lastChangedAt },
    },
  }),
  useDeviceStateSlice: (slice: unknown) => slice,
}))

vi.mock('../../../../generated/system-hooks', () => ({
  useDeviceManagerGetDevice: () => ({ data: undefined }),
  useDeviceManagerGetBindings: () => ({ data: undefined }),
  usePowerSourceGetStatus: () => ({ data: undefined, refetch: () => undefined }),
  usePowerSourcePowerOn: () => ({ mutate: () => undefined }),
  usePowerSourcePowerOff: () => ({ mutate: () => undefined }),
  usePowerSourceForceRestart: () => answering(),
  useMediaPlayerCommandsDescribe: () => ({ data: undefined }),
  useRemoteGetLayout: () => ({ data: undefined, status: 'pending' }),
  useRemoteGetAssumedStatus: () => ({ data: undefined }),
  useTemplateList: () => ({ data: undefined, status: 'pending' }),
  useRemoteSendCommand: () => ({ mutate: () => undefined }),
  useConsumablesReset: () => ({ mutate: () => undefined }),
}))

vi.mock('../../../../hooks/use-capability-presence', () => ({
  useCapabilityPresence: () => 'absent',
}))

vi.mock('../../../device-picker/device-provider-label', () => ({
  useDeviceProviderLabelsWith: () => new Map(),
}))

vi.mock('../../../device-history/use-device-history', () => ({
  useDeviceSeriesList: () => ({ presence: 'absent', list: { status: 'pending' } }),
}))

import { useCardCommon } from '../use-card-common'

describe('useCardCommon supply command', () => {
  it('puts a cap refusal on the reason line, and clears it on the next accepted answer', () => {
    status.answer = { accepted: false, reason: 'switch-offline', message: 'Plug is offline' }
    const { result } = renderHook(() => useCardCommon({ deviceId: 1, canActuate: true }))
    expect(result.current.common.notice).toBeNull()

    act(() => result.current.actions.onSupply?.('restart'))
    expect(result.current.common.notice).toBe('Command failed: Plug is offline')

    status.answer = { accepted: true }
    act(() => result.current.actions.onSupply?.('restart'))
    expect(result.current.common.notice).toBeNull()
  })
})
