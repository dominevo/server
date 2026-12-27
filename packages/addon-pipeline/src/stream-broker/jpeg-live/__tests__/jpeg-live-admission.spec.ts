import { describe, expect, it, vi } from 'vitest'

import { decideJpegAdmission, type JpegAdmissionPorts } from '../jpeg-live-admission.js'

function ports(over: Partial<JpegAdmissionPorts> = {}): JpegAdmissionPorts & {
  wake: ReturnType<typeof vi.fn<JpegAdmissionPorts['wake']>>
} {
  const wake = vi.fn<JpegAdmissionPorts['wake']>(async () => null)
  return {
    isDisabled: () => false,
    isSleeper: async () => false,
    readSleeping: async () => false,
    info: () => {},
    ...over,
    wake,
  }
}

const input = (liveIntent: boolean) => ({ deviceId: 640, camStreamId: 'native:low', liveIntent })

describe('jpeg live admission — a battery camera is not woken without live intent', () => {
  it('admits a mains camera without touching the wake', async () => {
    const p = ports()
    expect(await decideJpegAdmission(p, input(false))).toEqual({ admit: true })
    expect(p.wake).not.toHaveBeenCalled()
  })

  it('refuses a sleeping battery camera and never wakes it', async () => {
    const p = ports({ isSleeper: async () => true, readSleeping: async () => true })
    const result = await decideJpegAdmission(p, input(false))
    expect(result).toMatchObject({ admit: false, reason: 'battery-asleep' })
    expect(p.wake).not.toHaveBeenCalled()
  })

  it('treats a sleeper whose state is unknown as asleep', async () => {
    const p = ports({ isSleeper: async () => true, readSleeping: async () => null })
    expect(await decideJpegAdmission(p, input(false))).toMatchObject({
      admit: false,
      reason: 'battery-asleep',
    })
    expect(p.wake).not.toHaveBeenCalled()
  })

  it('admits an AWAKE battery camera without a wake', async () => {
    const p = ports({ isSleeper: async () => true, readSleeping: async () => false })
    expect(await decideJpegAdmission(p, input(false))).toEqual({ admit: true })
    expect(p.wake).not.toHaveBeenCalled()
  })

  it('wakes a sleeping camera ONLY when the request carries live intent', async () => {
    const p = ports({ isSleeper: async () => true, readSleeping: async () => true })
    expect(await decideJpegAdmission(p, input(true))).toEqual({ admit: true })
    expect(p.wake).toHaveBeenCalledWith(640, 'native:low')
  })

  it('says that it wakes the camera before it does, and says nothing of one it does not wake', async () => {
    const steps: string[] = []
    const asleep = { isSleeper: async () => true, readSleeping: async () => true }
    const onWaking = (): void => void steps.push('said')
    const p = ports(asleep)
    p.wake.mockImplementation(async () => {
      steps.push('woken')
      return null
    })
    await decideJpegAdmission(p, { ...input(false), onWaking })
    await decideJpegAdmission(ports(), { ...input(true), onWaking })
    await decideJpegAdmission(ports({ isSleeper: async () => true }), { ...input(true), onWaking })
    expect(steps).toEqual([])
    await decideJpegAdmission(p, { ...input(true), onWaking })
    expect(steps).toEqual(['said', 'woken'])
  })

  it('names a wake that delivered nothing', async () => {
    const p = ports({ isSleeper: async () => true, readSleeping: async () => true })
    p.wake.mockResolvedValue('still waking')
    expect(await decideJpegAdmission(p, input(true))).toEqual({
      admit: false,
      reason: 'battery-unavailable',
      detail: 'still waking',
    })
  })

  it('refuses a device the operator switched off', async () => {
    const p = ports({ isDisabled: () => true })
    expect(await decideJpegAdmission(p, input(true))).toMatchObject({
      admit: false,
      reason: 'source-unavailable',
    })
  })
})
