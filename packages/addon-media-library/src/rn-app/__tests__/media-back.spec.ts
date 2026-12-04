import { describe, expect, it, vi } from 'vitest'
import { popStack, type BackTarget } from '../media-back.js'

function nav(over: Partial<BackTarget> = {}): BackTarget & { goBack: ReturnType<typeof vi.fn> } {
  return { isReady: () => true, canGoBack: () => true, goBack: vi.fn(), ...over } as BackTarget & {
    goBack: ReturnType<typeof vi.fn>
  }
}

describe('popStack (the host Back handler)', () => {
  it('pops a screen and reports it handled', () => {
    const n = nav()
    expect(popStack(n)).toBe(true)
    expect(n.goBack).toHaveBeenCalledTimes(1)
  })

  it('at the stack root yields to the host without popping', () => {
    const n = nav({ canGoBack: () => false })
    expect(popStack(n)).toBe(false)
    expect(n.goBack).not.toHaveBeenCalled()
  })

  it('yields before the container is ready or mounted', () => {
    const n = nav({ isReady: () => false })
    expect(popStack(n)).toBe(false)
    expect(n.goBack).not.toHaveBeenCalled()
    expect(popStack(null)).toBe(false)
  })
})
