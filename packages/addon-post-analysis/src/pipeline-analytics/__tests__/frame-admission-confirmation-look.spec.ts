/**
 * planning#1376 — the stationary registry waits for the departure confirmation
 * look to ANSWER before it retires an entry on absence, so FrameAdmission must
 * report what each look came back as through `ask.onSettled`.
 */
import { createTRPCClient, TRPCClientError, type TRPCLink } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readNodePin, type AppRouter } from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'

import { FrameLagObserver } from '../frame-lag-observer.js'
import {
  FrameAdmission,
  LOOK_CALL_TIMEOUT_MS,
  type ConfirmationLookAsk,
} from '../frame/frame-admission.js'
import { FrameState } from '../frame/frame-state.js'
import type { ConfirmationLookOutcome } from '../pipeline/stationary/stationary-types.js'

const DEV = 617

type RunnerAnswer = { started: boolean; refusedBecause?: string } | Error

interface World {
  /** What `getPipelineAssignment` says: the node the camera is attached to NOW. */
  assignment?: string | null | Error
  /** The node the last frames came from (a remembered node). */
  lastRunner?: string
  /** One answer per node; a node absent from the map refuses `not-attached`. */
  burst: Readonly<Record<string, RunnerAnswer>>
  /** Nodes whose burst call never comes back. */
  hang?: readonly string[]
  /** The assignment read never comes back. */
  assignmentHangs?: boolean
}

function admissionWith(world: World): {
  admission: FrameAdmission
  settled: ConfirmationLookOutcome[]
  ask: ConfirmationLookAsk
  asked: string[]
  logs: { msg: string; meta?: Record<string, unknown>; tags?: Record<string, unknown> }[]
} {
  const asked: string[] = []
  const link: TRPCLink<AppRouter> =
    () =>
    ({ op }) =>
      observable((observer) => {
        const reply = (data: unknown): void => {
          observer.next({ result: { type: 'data', data } })
          observer.complete()
        }
        if (op.path.endsWith('getPipelineAssignment')) {
          if (world.assignmentHangs === true) return
          const a = world.assignment
          if (a instanceof Error) observer.error(TRPCClientError.from(a))
          else
            reply(
              a === undefined || a === null
                ? null
                : {
                    deviceId: DEV,
                    agentNodeId: a,
                    pinned: false,
                    reason: 'capacity',
                    assignedAt: 0,
                  },
            )
          return
        }
        const node = readNodePin(op.context) ?? '(unpinned)'
        asked.push(node)
        if (world.hang?.includes(node) === true) return
        const answer = world.burst[node] ?? { started: false, refusedBecause: 'not-attached' }
        if (answer instanceof Error) observer.error(TRPCClientError.from(answer))
        else reply(answer)
      })
  const frameState = new FrameState()
  if (world.lastRunner !== undefined) frameState.lastRunnerNodeByDevice.set(DEV, world.lastRunner)
  const logs: { msg: string; meta?: Record<string, unknown>; tags?: Record<string, unknown> }[] = []
  const logger = {
    debug: (msg: string, c?: { meta?: Record<string, unknown>; tags?: Record<string, unknown> }) =>
      logs.push({ msg, ...c }),
  }
  const admission = new FrameAdmission({
    ctx: () => {
      const base = fakeAddonContext({ api: createTRPCClient<AppRouter>({ links: [link] }) })
      return { ...base, logger: Object.assign(base.logger, logger) }
    },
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
  return { admission, settled, ask, asked, logs }
}

describe('FrameAdmission.requestConfirmationLook reports the outcome (planning#1376)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(w: World) {
    const h = admissionWith(w)
    h.admission.requestConfirmationLook(h.ask)
    await vi.advanceTimersByTimeAsync(3_000)
    return h
  }

  it('no node to ask: failed', async () => {
    const { settled, asked } = await run({ burst: {} })
    expect(settled).toEqual(['failed'])
    expect(asked).toEqual([])
  })

  it('the runner started the burst: answered', async () => {
    const { settled } = await run({ lastRunner: 'node-b', burst: { 'node-b': { started: true } } })
    expect(settled).toEqual(['answered'])
  })

  it('the call rejects everywhere: failed', async () => {
    const { settled } = await run({ lastRunner: 'node-b', burst: { 'node-b': new Error('boom') } })
    expect(settled).toEqual(['failed'])
  })

  it('asks the node the camera is attached to NOW, not the remembered one', async () => {
    const { settled, asked } = await run({
      assignment: 'hub',
      lastRunner: 'little-unraid',
      burst: { hub: { started: true } },
    })
    expect(asked).toEqual(['hub'])
    expect(settled).toEqual(['answered'])
  })

  it('the first node refuses not-attached and another has the camera: the second answers, once each', async () => {
    const { settled, asked } = await run({
      assignment: 'node-a',
      lastRunner: 'node-b',
      burst: { 'node-b': { started: true } },
    })
    expect(asked).toEqual(['node-a', 'node-b'])
    expect(settled).toEqual(['answered'])
  })

  it('not-watching on the first node also moves on to the second', async () => {
    const { settled, asked } = await run({
      assignment: 'node-a',
      lastRunner: 'node-b',
      burst: {
        'node-a': { started: false, refusedBecause: 'not-watching' },
        'node-b': { started: true },
      },
    })
    expect(asked).toEqual(['node-a', 'node-b'])
    expect(settled).toEqual(['answered'])
  })

  it('both refuse: no answer, bounded to two asks, every refusal logged with the device tag', async () => {
    const { settled, asked, logs } = await run({
      assignment: 'node-a',
      lastRunner: 'node-b',
      burst: {
        'node-a': { started: false, refusedBecause: 'not-attached' },
        'node-b': { started: false, refusedBecause: 'not-watching' },
      },
    })
    expect(asked).toEqual(['node-a', 'node-b'])
    expect(settled).toEqual(['refused'])
    const refusals = logs.filter((l) => l.msg === 'departure confirmation look refused')
    expect(refusals.map((l) => l.meta?.['nodeId'])).toEqual(['node-a', 'node-b'])
    expect(refusals.map((l) => l.meta?.['refusedBecause'])).toEqual([
      'not-attached',
      'not-watching',
    ])
    expect(refusals.every((l) => l.tags?.['deviceId'] === DEV)).toBe(true)
  })

  it('the first node throws: the second is asked', async () => {
    const { settled, asked } = await run({
      assignment: 'node-a',
      lastRunner: 'node-b',
      burst: { 'node-a': new Error('boom'), 'node-b': { started: true } },
    })
    expect(asked).toEqual(['node-a', 'node-b'])
    expect(settled).toEqual(['answered'])
  })

  it('a sleeping battery camera is a protection, not a routing fault: no second node is asked', async () => {
    const { settled, asked } = await run({
      assignment: 'node-a',
      lastRunner: 'node-b',
      burst: { 'node-a': { started: false, refusedBecause: 'battery-asleep' } },
    })
    expect(asked).toEqual(['node-a'])
    expect(settled).toEqual(['refused'])
  })

  it('a burst already running is an answer in progress', async () => {
    const { settled } = await run({
      assignment: 'node-a',
      burst: { 'node-a': { started: false, refusedBecause: 'already-bursting' } },
    })
    expect(settled).toEqual(['answered'])
  })

  it('an assignment read that never comes back times out; the remembered node is still asked', async () => {
    const h = admissionWith({
      assignmentHangs: true,
      lastRunner: 'node-b',
      burst: { 'node-b': { started: true } },
    })
    h.admission.requestConfirmationLook(h.ask)
    await vi.advanceTimersByTimeAsync(3_000 + LOOK_CALL_TIMEOUT_MS + 10)
    expect(h.asked).toEqual(['node-b'])
    expect(h.settled).toEqual(['answered'])
  })

  it('a burst call that never comes back times out; the next node is asked, and the ask settles', async () => {
    const h = admissionWith({
      assignment: 'node-a',
      lastRunner: 'node-b',
      hang: ['node-a'],
      burst: { 'node-b': { started: true } },
    })
    h.admission.requestConfirmationLook(h.ask)
    await vi.advanceTimersByTimeAsync(3_000 + LOOK_CALL_TIMEOUT_MS + 10)
    expect(h.asked).toEqual(['node-a', 'node-b'])
    expect(h.settled).toEqual(['answered'])
  })

  it('every node hangs: the ask settles as failed, bounded', async () => {
    const h = admissionWith({
      assignment: 'node-a',
      lastRunner: 'node-b',
      hang: ['node-a', 'node-b'],
      burst: {},
    })
    h.admission.requestConfirmationLook(h.ask)
    await vi.advanceTimersByTimeAsync(3_000 + 2 * LOOK_CALL_TIMEOUT_MS + 10)
    expect(h.settled).toEqual(['failed'])
  })

  it('the assignment read fails: the remembered node is still asked', async () => {
    const { settled, asked } = await run({
      assignment: new Error('orchestrator down'),
      lastRunner: 'node-b',
      burst: { 'node-b': { started: true } },
    })
    expect(asked).toEqual(['node-b'])
    expect(settled).toEqual(['answered'])
  })
})
