import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { stepRefusalOf, useStepIssues } from '../step-refusal'

describe('stepRefusalOf — which step a refused save names', () => {
  it('reads a scheduler step path and the text after it', () => {
    const message =
      '[invalid-scheduler] profiles.1.points.2.steps.0: device 999 no longer exists (named by a switch.on step): remove it or replace it'
    expect(stepRefusalOf(message)).toEqual({
      profile: 1,
      point: 2,
      step: 0,
      text: 'device 999 no longer exists (named by a switch.on step): remove it or replace it',
    })
  })

  it('reads an action step path, which has no profile or point', () => {
    expect(stepRefusalOf('[invalid-steps] steps.3: device 5 does not offer cover.open')).toEqual({
      step: 3,
      text: 'device 5 does not offer cover.open',
    })
  })

  it('names nothing for a message that carries no step', () => {
    expect(stepRefusalOf('[invalid-scheduler] profiles.0.days: Pick at least one day')).toBeNull()
    expect(stepRefusalOf('network down')).toBeNull()
  })
})

describe('useStepIssues — a refusal lives only as long as the draft it refused', () => {
  const REFUSED = '[invalid-steps] steps.1: device 7 no longer exists: remove it or replace it'

  it('names the step while the refused draft is unchanged', () => {
    const draft = { steps: [] }
    const { result } = renderHook(({ error, d }) => useStepIssues(error, d), {
      initialProps: { error: REFUSED as string | null, d: draft },
    })
    expect(result.current?.get(1)).toContain('no longer exists')
  })

  it('lets go as soon as the draft is edited', () => {
    const { result, rerender } = renderHook(({ error, d }) => useStepIssues(error, d), {
      initialProps: { error: null as string | null, d: { steps: [] as number[] } },
    })
    const refused = { steps: [1] }
    rerender({ error: null, d: refused })
    rerender({ error: REFUSED, d: refused })
    expect(result.current?.get(1)).toBeDefined()
    rerender({ error: REFUSED, d: { steps: [] } })
    expect(result.current).toBeUndefined()
  })

  it('says nothing when there is no error', () => {
    const { result } = renderHook(() => useStepIssues(null, {}))
    expect(result.current).toBeUndefined()
  })
})
