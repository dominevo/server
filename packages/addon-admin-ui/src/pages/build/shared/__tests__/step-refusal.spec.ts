import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SchedulerInput } from '@dominevo/types'
import { createInstance } from 'i18next'
import { refusalSentence, stepRefusalOf, useStepIssues } from '../step-refusal'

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

const i18n = createInstance()
await i18n.init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
const t = i18n.t.bind(i18n)

describe('refusalSentence — the banner in words, not a path and a code', () => {
  const sent: SchedulerInput = {
    name: 'Blinds',
    enabled: true,
    priority: 0,
    maxLateMs: 600_000,
    profiles: [
      {
        id: 'p',
        name: 'Weekdays',
        enabled: true,
        days: ['mon'],
        points: [{ id: 'a', at: { kind: 'clock', hh: 8, mm: 5 }, mode: 'edge', steps: [] }],
      },
    ],
  }

  it('names the profile, the point and the step of a scheduler, one-based', () => {
    const message =
      '[invalid-scheduler] profiles.0.points.0.steps.1: device 999 no longer exists (named by a cover.open step): remove it or replace it'
    const text = refusalSentence(message, t, sent)
    expect(text).toBe(
      'Profile "Weekdays", point 08:05, step 2: device 999 no longer exists (named by a cover.open step): remove it or replace it',
    )
    expect(text).not.toContain('invalid-scheduler')
    expect(text).not.toContain('profiles.0')
  })

  it('says only the step for an action or an automation', () => {
    expect(refusalSentence('steps.2: device 7 no longer exists', t)).toBe(
      'Step 3: device 7 no longer exists',
    )
  })

  it('drops the code from a refusal that names no step', () => {
    expect(refusalSentence('[invalid-scheduler] name is required', t)).toBe('name is required')
  })
})
