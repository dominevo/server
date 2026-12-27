/**
 * The fifth sweep target: is the SHELL behind the release contract?
 *
 * The 2026-08-02 hub ran `dominevo-server:intel-1.1.74` — 13 days old, from a
 * repository that had been renamed and received no builds — while
 * `runningVersion` was perfectly current because `applyServerUpdate` swaps the
 * data-root and never touches the image. Every existing surface said "up to
 * date". `assessImageContract` produced the verdict; nothing published it.
 *
 * The properties pinned here are the ones that failure teaches:
 *  - a check that cannot answer must NOT publish, because an empty snapshot
 *    clears the dedup state and reads as "everything is fine";
 *  - and a branch that drops work says so, with the node id on the line.
 */
import type { IEventBus, IScopedLogger, ServerPackageStatus } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { UpdateAvailabilityEmitter } from '../../update-availability-emitter.js'
import { WrapperUpdateChecker, WRAPPER_PACKAGE_NAME } from '../wrapper-update-checker.js'

type Emitted = { readonly category: string; readonly data: Record<string, unknown> }

function recordingBus(): { bus: IEventBus; events: Emitted[] } {
  const events: Emitted[] = []
  const bus = {
    emit: (event: { category: string; data: Record<string, unknown> }) => {
      events.push({ category: event.category, data: event.data })
    },
  } as unknown as IEventBus
  return { bus, events }
}

/** What is announced; `update.snapshot` is state. */
const news = (events: readonly Emitted[]): readonly Emitted[] =>
  events.filter((event) => event.category === 'update.available')

function recordingLogger(): { logger: IScopedLogger; warns: { message: string; meta: unknown }[] } {
  const warns: { message: string; meta: unknown }[] = []
  const logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (message: string, meta?: unknown) => {
      warns.push({ message, meta })
    },
    error: () => undefined,
  } as unknown as IScopedLogger
  return { logger, warns }
}

function status(overrides: Partial<ServerPackageStatus>): ServerPackageStatus {
  return {
    packageName: '@dominevo/server',
    runningVersion: '1.2.32',
    nodeRuntimeVersion: '24.0.0',
    activeVersion: '1.2.32',
    previousVersion: null,
    seedVersion: '1.1.74',
    latestVersion: '1.2.32',
    updateAvailable: false,
    bootMode: 'data-root',
    updateState: 'idle',
    pendingVersion: null,
    rolledBack: null,
    stateFileCorrupt: false,
    lastCheckedAtMs: 1,
    imageContract: {
      state: 'behind-patch',
      seedVersion: '1.1.74',
      imageVersion: '0.1.1',
      contractVersion: '0.1.5',
      contractSource: 'registry',
      message: 'behind',
    },
    wrapper: {
      kind: 'docker',
      evidence: [
        { fact: 'dockerenv-file', mode: 'observed', holds: true, detail: '/.dockerenv exists' },
      ],
      currentVersion: '1.1.74',
    },
    ...overrides,
  }
}

function makeChecker(readStatus: (nodeId: string, isHub: boolean) => Promise<ServerPackageStatus>) {
  const { bus, events } = recordingBus()
  const { logger, warns } = recordingLogger()
  const emitter = new UpdateAvailabilityEmitter(bus, { type: 'core', id: 'wrapper-update-check' })
  const checker = new WrapperUpdateChecker({ emitter, logger, readStatus })
  return { checker, events, warns }
}

describe('WrapperUpdateChecker', () => {
  it('announces a newer released image by product version, on a docker shell', async () => {
    const { checker, events } = makeChecker(async () => status({}))

    await checker.check('hub', true)

    expect(events).toHaveLength(1)
    expect(events[0]?.data).toMatchObject({
      target: 'wrapper',
      packageName: WRAPPER_PACKAGE_NAME,
      currentVersion: '0.1.1',
      latestVersion: '0.1.5',
      releasedImage: true,
      nodeId: 'hub',
      // The shell decides the sentence — there is no button to decide instead.
      wrapperKind: 'docker',
    })
  })

  it('stays silent on a second sweep that finds the same divergence', async () => {
    const { checker, events } = makeChecker(async () => status({}))

    await checker.check('hub', true)
    await checker.check('hub', true)

    expect(news(events)).toHaveLength(1)
  })

  it('announces even when the shell is contradictory — the divergence is still real', async () => {
    const { checker, events } = makeChecker(async () =>
      status({
        wrapper: {
          kind: 'contradictory',
          evidence: [
            { fact: 'dockerenv-file', mode: 'observed', holds: true, detail: '/.dockerenv exists' },
            {
              fact: 'electron-app-version-env',
              mode: 'declared',
              holds: true,
              detail: 'DOMINEVO_AGENT_APP_VERSION=1.4.2',
            },
          ],
          currentVersion: null,
        },
      }),
    )

    await checker.check('hub', true)

    expect(events[0]?.data).toMatchObject({ wrapperKind: 'contradictory' })
  })

  it('publishes an EMPTY snapshot only when the shell really is in sync', async () => {
    const inSync = status({
      imageContract: {
        state: 'in-sync',
        seedVersion: '1.2.32',
        imageVersion: '0.1.5',
        contractVersion: '0.1.5',
        contractSource: 'registry',
        message: 'in sync',
      },
    })
    const { checker, events, warns } = makeChecker(async () => inSync)

    await checker.check('hub', true)

    expect(events).toEqual([
      { category: 'update.snapshot', data: { target: 'wrapper', nodeId: 'hub', packages: [] } },
    ])
    expect(warns).toHaveLength(0)
  })

  it('announces one released image once, and the next one again', async () => {
    let released = '0.1.5'
    const { checker, events } = makeChecker(async () => {
      const base = status({})
      return base.imageContract === undefined
        ? base
        : { ...base, imageContract: { ...base.imageContract, contractVersion: released } }
    })
    await checker.check('hub', true)
    await checker.check('hub', true)
    released = '0.1.6'
    await checker.check('hub', true)
    expect(news(events).map((event) => event.data['latestVersion'])).toEqual(['0.1.5', '0.1.6'])
  })

  it('does not say a version the image never said', async () => {
    const { checker, events } = makeChecker(async () =>
      status({
        imageContract: {
          state: 'behind-series',
          seedVersion: '0.1.60',
          imageVersion: null,
          contractVersion: '0.1.5',
          contractSource: 'registry',
          message: 'older',
        },
      }),
    )
    await checker.check('hub', true)
    expect(events[0]?.data).toMatchObject({ currentVersion: '', latestVersion: '0.1.5' })
  })

  it('says nothing about a node that still compares its baked server with npm', async () => {
    const { checker, events, warns } = makeChecker(async () =>
      status({
        imageContract: {
          state: 'behind-patch',
          seedVersion: '0.1.107',
          contractVersion: '0.1.134',
          contractSource: 'registry',
          message: 'behind',
        },
      }),
    )
    await checker.check('agent-a', false)
    expect(events).toEqual([])
    expect(warns).toHaveLength(1)
  })

  it('does NOT publish when the contract verdict is unknown, and logs the drop with the node id', async () => {
    const { checker, events, warns } = makeChecker(async () =>
      status({
        imageContract: {
          state: 'unknown',
          seedVersion: null,
          imageVersion: null,
          contractVersion: null,
          contractSource: null,
          message: 'no seed',
        },
      }),
    )

    await checker.check('agent-a', false)

    // An empty snapshot would clear the dedup state and read as "converged".
    expect(events).toHaveLength(0)
    const dropped = warns.find((w) => /wrapper/i.test(w.message))
    expect(dropped).toBeDefined()
    expect(dropped?.meta).toMatchObject({ tags: { nodeId: 'agent-a' } })
  })

  it('an inconclusive sweep does not WIPE the standing announcement', async () => {
    // The dedup state is what keeps the operator from being re-told every six
    // hours. An empty snapshot clears it — so a sweep that proved nothing must
    // not publish one, or the next real check re-announces the same fact.
    const behind = status({})
    const inconclusive = status({
      imageContract: {
        state: 'ahead',
        seedVersion: '1.3.0',
        imageVersion: '0.1.6',
        contractVersion: '0.1.5',
        contractSource: 'registry',
        message: 'stale check',
      },
    })
    const answers = [behind, inconclusive, behind]
    let call = 0
    const { checker, events } = makeChecker(async () => answers[call++] ?? behind)

    await checker.check('hub', true)
    await checker.check('hub', true)
    await checker.check('hub', true)

    expect(news(events)).toHaveLength(1)
  })

  it('THROWS when the node cannot answer, so the scheduler records an error and never a clean bill', async () => {
    const { checker, events } = makeChecker(async () => status({ wrapper: undefined }))

    await expect(checker.check('mac-mini', false)).rejects.toThrow(/wrapper/i)
    expect(events).toHaveLength(0)
  })

  it('propagates a transport failure rather than swallowing it into "no update"', async () => {
    const readStatus = vi.fn(async () => {
      throw new Error('server-management unreachable')
    })
    const { checker, events } = makeChecker(readStatus as never)

    await expect(checker.check('mac-mini', false)).rejects.toThrow('server-management unreachable')
    expect(events).toHaveLength(0)
  })
})
