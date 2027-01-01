/**
 * The sweep of a superseded package on both roles (D1342): what each role
 * answers to "which package serves this addon", and when the sweep runs.
 *
 * A fork that returned is not an addon that started. The hub's registry and the
 * agent answer from what a runner said after its own start, and the sweep runs
 * again at each such report, so the retired folder neither goes too early nor
 * waits for another boot.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AgentServedAddons, type AgentLoadedAddon } from '../agent/agent-served-addons.js'
import { ChildServedAddons } from '../child-served-addons.js'
import {
  runCleanupAtHealthyBoot,
  type CleanupRunnerOptions,
  type CleanupSweeps,
  type ServedAddonsSource,
} from '../single-copy-cleanup-runner.js'

const BUNDLE = '@acme/addon-library'

describe('what a forked child said it hosts', () => {
  it('counts only for the connection that said it', () => {
    const served = new ChildServedAddons()
    expect(served.note('media', 1, ['library', 'converter'])).toBe(true)
    expect(served.serves('media', 'converter', 1)).toBe(true)
    expect(served.serves('media', 'converter', 2)).toBe(false)
    expect(served.serves('media', 'converter', null)).toBe(false)
    expect(served.serves('media', 'other', 1)).toBe(false)
    expect(served.serves('elsewhere', 'converter', 1)).toBe(false)
  })

  it('says whether a frame told something new', () => {
    const served = new ChildServedAddons()
    served.note('media', 1, ['library'])
    expect(served.note('media', 1, ['library'])).toBe(false)
    expect(served.note('media', 1, ['library', 'converter'])).toBe(true)
    expect(served.note('media', 2, ['library', 'converter'])).toBe(true)
  })

  it('a closed connection takes its word with it, and never that of its successor', () => {
    const served = new ChildServedAddons()
    served.note('media', 1, ['converter'])
    served.note('media', 2, ['converter'])
    served.forget('media', 1)
    expect(served.serves('media', 'converter')).toBe(true)
    served.forget('media', 2)
    expect(served.serves('media', 'converter')).toBe(false)
  })
})

describe('which package an agent serves an addon from', () => {
  const plan = (runners: Readonly<Record<string, string>>) => ({
    resolve: (addonId: string): string => runners[addonId] ?? addonId,
    addonsOf: (runnerId: string): readonly string[] =>
      Object.entries(runners)
        .filter(([, runner]) => runner === runnerId)
        .map(([addonId]) => addonId),
  })
  const running: AgentLoadedAddon = { status: 'running', packageName: BUNDLE }

  it('an addon whose runner was spawned and has not said it started is served by nobody', () => {
    const agent = new AgentServedAddons(
      new Map([['converter', running]]),
      plan({ converter: 'media' }),
    )
    expect(agent.servingPackageOf('converter')).toBeNull()
  })

  it('an addon whose spawn failed is served by nobody, whatever its runner says later', () => {
    const failed: AgentLoadedAddon = { status: 'error', packageName: BUNDLE }
    const agent = new AgentServedAddons(
      new Map([['converter', failed]]),
      plan({ converter: 'media' }),
    )
    agent.childRegistered('media', 1, ['converter'])
    expect(agent.servingPackageOf('converter')).toBeNull()
  })

  it('is served once its runner named it after the start, until that runner goes', () => {
    const agent = new AgentServedAddons(
      new Map([['converter', running]]),
      plan({ converter: 'media' }),
    )
    const told: number[] = []
    agent.onAddonsServed(() => told.push(1))

    // The frame a runner sends before its addons start names nothing.
    agent.childRegistered('media', 1, undefined)
    expect(agent.servingPackageOf('converter')).toBeNull()
    expect(told).toEqual([])

    agent.childRegistered('media', 1, ['converter'])
    expect(agent.servingPackageOf('converter')).toBe(BUNDLE)
    expect(told).toEqual([1])

    agent.childGone('media', 1)
    expect(agent.servingPackageOf('converter')).toBeNull()
  })

  it('a runner that started without the addon does not serve it', () => {
    const agent = new AgentServedAddons(
      new Map([['converter', running]]),
      plan({ converter: 'media' }),
    )
    agent.childRegistered('media', 1, ['library'])
    expect(agent.servingPackageOf('converter')).toBeNull()
  })

  it('an addon the agent hosts in its own process is served while it runs', () => {
    const agent = new AgentServedAddons(new Map([['forwarder', running]]), plan({}))
    expect(agent.servingPackageOf('forwarder')).toBe(BUNDLE)
    expect(agent.servingPackageOf('unknown')).toBeNull()
  })
})

describe('the sweep at a healthy boot, and after it', () => {
  interface Site {
    readonly source: ServedAddonsSource & { readonly say: () => void }
    readonly sweeps: CleanupSweeps
    readonly ran: string[]
    readonly proofs: (string | null)[]
    readonly disk: { superseded: boolean }
  }

  function site(): Site {
    const listeners: (() => void)[] = []
    const served: { by: string | null } = { by: null }
    const ran: string[] = []
    const proofs: (string | null)[] = []
    const disk = { superseded: true }
    const record =
      (name: string) =>
      async (
        opts: CleanupRunnerOptions,
      ): Promise<{ removed: string[]; failed: string[]; refused: boolean }> => {
        ran.push(name)
        proofs.push(opts.servedBy?.('converter') ?? null)
        return { removed: [], failed: [], refused: false }
      }
    return {
      source: {
        servingPackageOf: () => served.by,
        onAddonsServed: (listener) => listeners.push(listener),
        say: () => {
          served.by = BUNDLE
          for (const listener of listeners) listener()
        },
      },
      sweeps: {
        all: record('all'),
        superseded: record('superseded'),
        anySuperseded: () => disk.superseded,
      },
      ran,
      proofs,
      disk,
    }
  }
  const opts = { dataDir: '/data', addonRoot: '/data/addons', log: (): void => undefined }
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

  it('sweeps once with the source as the proof, and again when a runner says what it started', async () => {
    const s = site()
    await runCleanupAtHealthyBoot(opts, s.source, s.sweeps)
    expect(s.ran).toEqual(['all'])
    expect(s.proofs).toEqual([null])

    s.source.say()
    await settle()
    expect(s.ran).toEqual(['all', 'superseded'])
    expect(s.proofs).toEqual([null, BUNDLE])
  })

  it('a report made while the boot sweep runs is answered after it, not beside it and not lost', async () => {
    const s = site()
    let finish = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      finish = resolve
    })
    const boot = runCleanupAtHealthyBoot(opts, s.source, {
      ...s.sweeps,
      all: async (o) => {
        const result = await s.sweeps.all(o)
        await gate
        return result
      },
    })
    s.source.say()
    await settle()
    expect(s.ran).toEqual(['all'])

    finish()
    await boot
    await settle()
    expect(s.ran).toEqual(['all', 'superseded'])
    expect(s.proofs).toEqual([null, BUNDLE])
  })

  it('a report with no superseded package on disk costs one look and no sweep', async () => {
    const s = site()
    await runCleanupAtHealthyBoot(opts, s.source, s.sweeps)
    s.disk.superseded = false
    s.source.say()
    await settle()
    expect(s.ran).toEqual(['all'])
  })

  it.each([
    ['the hub', 'main.ts', 'addonRegistry'],
    ['the agent', 'agent/main.ts', 'agentServed'],
  ])('%s hands its own source to that one sweep, and answers nothing by itself', (_role, file, source) => {
    const text = fs.readFileSync(path.join(__dirname, '..', file), 'utf-8')
    const call = text.slice(text.indexOf('void runCleanupAtHealthyBoot('))
    expect(call.slice(0, call.indexOf(')\n'))).toContain(`    ${source},\n`)
    expect(text).not.toContain('servedBy:')
    expect(text).not.toContain('runSingleCopyCleanup')
  })
})
