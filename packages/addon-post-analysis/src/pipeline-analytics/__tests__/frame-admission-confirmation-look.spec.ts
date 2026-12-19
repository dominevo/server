/**
 * planning#1376 — the stationary registry waits for the departure confirmation
 * look to ANSWER before it retires an entry on absence, so FrameAdmission must
 * report what each look came back as through `ask.onSettled`.
 */
import { createTRPCClient, TRPCClientError, type TRPCLink } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppRouter } from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'

import { FrameLagObserver } from '../frame-lag-observer.js'
import { FrameAdmission, type ConfirmationLookAsk } from '../frame/frame-admission.js'
import { FrameState } from '../frame/frame-state.js'
import type { ConfirmationLookOutcome } from '../pipeline/stationary/stationary-types.js'

const DEV = 617

type RunnerAnswer = { started: boolean; refusedBecause?: string } | Error

function admissionWith(
  answer: RunnerAnswer,
  withRunner = true,
): {
  admission: FrameAdmission
  settled: ConfirmationLookOutcome[]
  ask: ConfirmationLookAsk
} {
  const link: TRPCLink<AppRouter> = () => () =>
    observable((observer) => {
      if (answer instanceof Error) observer.error(TRPCClientError.from(answer))
      else {
        observer.next({ result: { type: 'data', data: answer } })
        observer.complete()
      }
    })
  const frameState = new FrameState()
  if (withRunner) frameState.lastRunnerNodeByDevice.set(DEV, 'little-unraid')
  const admission = new FrameAdmission({
    ctx: () => fakeAddonContext({ api: createTRPCClient<AppRouter>({ links: [link] }) }),
    frameState,
    frameLag: new FrameLagObserver(),
    shuttingDown: () => false,
    processFrame: async () => undefined,
  })
  const settled: ConfirmationLookOutcome[] = []
  const ask: ConfirmationLookAsk = {
    deviceId: DEV,
    entryId: 'a003c217',
    afterMs: 3_000,
    frames: 5,
    onSettled: (outcome) => settled.push(outcome),
  }
  return { admission, settled, ask }
}

describe('FrameAdmission.requestConfirmationLook reports the outcome (planning#1376)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('no runner to ask: failed, at once', () => {
    const { admission, settled, ask } = admissionWith({ started: true }, false)
    admission.requestConfirmationLook(ask)
    expect(settled).toEqual(['failed'])
  })

  it('the runner started the burst: answered', async () => {
    const { admission, settled, ask } = admissionWith({ started: true })
    admission.requestConfirmationLook(ask)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(settled).toEqual(['answered'])
  })

  it('the runner refused (not-watching): refused', async () => {
    const { admission, settled, ask } = admissionWith({
      started: false,
      refusedBecause: 'not-watching',
    })
    admission.requestConfirmationLook(ask)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(settled).toEqual(['refused'])
  })

  it('the call rejects: failed', async () => {
    const { admission, settled, ask } = admissionWith(new Error('boom'))
    admission.requestConfirmationLook(ask)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(settled).toEqual(['failed'])
  })
})
