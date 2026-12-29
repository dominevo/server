/**
 * The removal hook every exporter shares: delete leaves every instance, describe names them,
 * re-point moves the exposure (planning#1204) — and a failed read is never an empty answer.
 */
import { describe, expect, it } from 'vitest'
import type { IScopedLogger, LogExtras } from '../../interfaces/logging.js'
import { createExportRemovalHook, type ExportExposure } from '../export-removal-hook.js'

interface Line {
  readonly level: string
  readonly message: string
  readonly extras: LogExtras | undefined
}

function makeLogger(lines: Line[]): IScopedLogger {
  const at =
    (level: string) =>
    (message: string, extras?: LogExtras): void => {
      lines.push({ level, message, extras })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const SKILL_A: ExportExposure = { instanceId: 'a', instanceName: 'Home', deviceId: 5 }
const SKILL_B: ExportExposure = { instanceId: 'b', instanceName: 'Guest', deviceId: 5 }

function harness(initial: readonly ExportExposure[]) {
  const lines: Line[] = []
  let held = [...initial]
  const hook = createExportRemovalHook({
    owner: 'export-test',
    instanceNoun: 'Test skill',
    logger: makeLogger(lines),
    exposures: async () => held,
    unexpose: async (instanceId, deviceId) => {
      held = held.filter((e) => !(e.instanceId === instanceId && e.deviceId === deviceId))
    },
    move: async (instanceId, from, to) => {
      if (instanceId === 'b') throw new Error('skill b is not running')
      const merged = held.some((e) => e.instanceId === instanceId && e.deviceId === to)
      held = held.filter((e) => !(e.instanceId === instanceId && e.deviceId === from))
      if (!merged) held = [...held, { instanceId, instanceName: 'Home', deviceId: to }]
      return { merged }
    },
  })
  return { hook, lines, held: () => held }
}

describe('createExportRemovalHook', () => {
  it('a removed device leaves every instance, with the tagged log line', async () => {
    const h = harness([SKILL_A, SKILL_B, { ...SKILL_A, deviceId: 6 }])
    const out = await h.hook.onDeviceRemoved({ deviceId: 5, deletedAt: 1, providerAddonId: 'x' })
    expect(out.counts).toEqual({ exposures: 2 })
    expect(h.held().map((e) => e.deviceId)).toEqual([6])
    expect(h.lines.every((l) => l.extras?.tags?.['deviceId'] === 5)).toBe(true)
  })

  it('one instance that cannot unexpose does not stop the rest, and the failure is reported at the end', async () => {
    const lines: Line[] = []
    let held: readonly ExportExposure[] = [SKILL_A, SKILL_B]
    const hook = createExportRemovalHook({
      owner: 'export-test',
      instanceNoun: 'Test skill',
      logger: makeLogger(lines),
      exposures: async () => held,
      unexpose: async (instanceId, deviceId) => {
        if (instanceId === 'a') throw new Error('skill a is unreadable')
        held = held.filter((e) => !(e.instanceId === instanceId && e.deviceId === deviceId))
      },
      move: async () => ({ merged: false }),
    })
    await expect(
      hook.onDeviceRemoved({ deviceId: 5, deletedAt: 1, providerAddonId: 'x' }),
    ).rejects.toThrow(/skill a is unreadable/)
    expect(held.map((e) => e.instanceId)).toEqual(['a'])
    const failed = lines.find((l) => l.level === 'warn')
    expect(failed?.extras?.tags?.['deviceId']).toBe(5)
  })

  it('describeDeviceUse names the instances, and is failed (not empty) when unreadable', async () => {
    const h = harness([SKILL_A])
    const use = await h.hook.describeDeviceUse?.({ deviceId: 5 })
    expect(use?.references.map((r) => [r.refId, r.label])).toEqual([['a:5', 'Test skill Home']])
    const broken = createExportRemovalHook({
      owner: 'x',
      instanceNoun: 'x',
      logger: makeLogger([]),
      exposures: async () => {
        throw new Error('records unreadable')
      },
      unexpose: async () => {},
      move: async () => ({ merged: false }),
    })
    expect(await broken.describeDeviceUse?.({ deviceId: 5 })).toEqual({
      read: 'failed',
      error: 'records unreadable',
      references: [],
    })
  })

  it('a dry run moves nothing; a run moves, merges, and names the one that cannot move', async () => {
    const h = harness([SKILL_A, SKILL_B, { ...SKILL_A, deviceId: 9 }])
    const dry = await h.hook.repointDeviceReferences({
      fromDeviceId: 5,
      toDeviceId: 9,
      dryRun: true,
    })
    expect(dry.references.map((r) => r.outcome)).toEqual(['would-repoint', 'would-repoint'])
    expect(h.held()).toHaveLength(3)

    const real = await h.hook.repointDeviceReferences({
      fromDeviceId: 5,
      toDeviceId: 9,
      dryRun: false,
    })
    expect(real.references.map((r) => [r.refId, r.outcome])).toEqual([
      ['a:5', 'merged'],
      ['b:5', 'cannot-repoint'],
    ])
    expect(real.references[1]?.detail).toBe('skill b is not running')
    expect(h.held().map((e) => `${e.instanceId}:${e.deviceId}`)).toEqual(['b:5', 'a:9'])
    expect(h.lines.some((l) => l.level === 'warn' && l.extras?.tags?.['deviceId'] === 5)).toBe(true)
  })

  it("a moved exposure keeps its exposed name; the target's own name wins; a store failure is said in the detail", async () => {
    const store = new Map<number, Record<string, unknown>>([
      [5, { exposedNames: { a: 'Front door', b: 'Gate' } }],
      [9, { exposedNames: { b: 'Already named' } }],
    ])
    const names = {
      read: async (id: number) => store.get(id) ?? {},
      write: async (id: number, patch: Record<string, unknown>) => {
        store.set(id, { ...(store.get(id) ?? {}), ...patch })
      },
    }
    const lines: Line[] = []
    const hook = createExportRemovalHook({
      owner: 'export-test',
      instanceNoun: 'Test skill',
      logger: makeLogger(lines),
      names,
      exposures: async () => [SKILL_A, { ...SKILL_B, instanceId: 'b' }],
      unexpose: async () => {},
      move: async () => ({ merged: false }),
    })
    const out = await hook.repointDeviceReferences({
      fromDeviceId: 5,
      toDeviceId: 9,
      dryRun: false,
    })
    expect(store.get(9)).toEqual({ exposedNames: { b: 'Already named', a: 'Front door' } })
    expect(out.references.map((r) => r.detail.includes('exposed name moved'))).toEqual([
      true,
      false,
    ])

    const broken = createExportRemovalHook({
      owner: 'x',
      instanceNoun: 'x',
      logger: makeLogger(lines),
      names: {
        read: async () => {
          throw new Error('store down')
        },
        write: async () => {},
      },
      exposures: async () => [SKILL_A],
      unexpose: async () => {},
      move: async () => ({ merged: false }),
    })
    const failed = await broken.repointDeviceReferences({
      fromDeviceId: 5,
      toDeviceId: 9,
      dryRun: false,
    })
    expect(failed.references[0]?.outcome).toBe('repointed')
    expect(failed.references[0]?.detail).toContain('could not be carried: store down')
  })

  it('a selection moves only the exposures it names and says it honoured it', async () => {
    const h = harness([SKILL_A, { ...SKILL_A, instanceId: 'c' }])
    const out = await h.hook.repointDeviceReferences({
      fromDeviceId: 5,
      toDeviceId: 9,
      dryRun: false,
      only: { refs: [{ owner: 'export-test', kind: 'export', refId: 'c:3' }], recordedFor: 3 },
    })
    expect(out.references.map((r) => r.refId)).toEqual(['c:5'])
    expect(out.selected).toBe(true)
    expect(h.held().map((e) => `${e.instanceId}:${e.deviceId}`)).toEqual(['a:5', 'c:9'])
  })
})
