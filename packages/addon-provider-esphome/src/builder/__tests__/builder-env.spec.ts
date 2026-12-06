import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { DEFAULT_BUILDER_VERSION, ensureBuilderEnv, type BuilderEnvDeps } from '../builder-env.js'

interface Call {
  readonly cmd: string
  readonly args: readonly string[]
}

function rig(over: Partial<BuilderEnvDeps> = {}) {
  const installed = new Set<string>()
  const calls: Call[] = []
  const removed: string[] = []
  const envDeps: BuilderEnvDeps = {
    envsDir: '/data/builder/envs',
    ensurePython: async () => '/py/bin/python3',
    run: async (cmd, args) => {
      calls.push({ cmd, args })
    },
    exists: (p) => installed.has(p),
    remove: (p) => {
      removed.push(p)
    },
    ...over,
  }
  return { envDeps, calls, installed, removed }
}

const venvCalls = (calls: readonly Call[]): readonly Call[] =>
  calls.filter((c) => c.args[0] === '-m' && c.args[1] === 'venv')
const pipCalls = (calls: readonly Call[]): readonly Call[] =>
  calls.filter((c) => c.args.includes('pip'))

describe('ensureBuilderEnv', () => {
  it('installs the pinned default into its own per-version environment', async () => {
    const r = rig()
    const bin = await ensureBuilderEnv(r.envDeps, DEFAULT_BUILDER_VERSION)
    const venv = join('/data/builder/envs', DEFAULT_BUILDER_VERSION)
    expect(bin.startsWith(venv)).toBe(true)
    expect(venvCalls(r.calls)).toEqual([{ cmd: '/py/bin/python3', args: ['-m', 'venv', venv] }])
    expect(pipCalls(r.calls)[0]?.args.join(' ')).toContain(
      `esphome-device-builder[esphome]==${DEFAULT_BUILDER_VERSION}`,
    )
    expect(pipCalls(r.calls)[0]?.cmd.startsWith(venv)).toBe(true)
  })

  it('a different version installs beside the default, never over it', async () => {
    const r = rig()
    const a = await ensureBuilderEnv(r.envDeps, DEFAULT_BUILDER_VERSION)
    const b = await ensureBuilderEnv(r.envDeps, '9.9.9')
    expect(a).not.toBe(b)
    expect(b.startsWith(join('/data/builder/envs', '9.9.9'))).toBe(true)
    expect(venvCalls(r.calls).map((c) => c.args[2])).toEqual([
      join('/data/builder/envs', DEFAULT_BUILDER_VERSION),
      join('/data/builder/envs', '9.9.9'),
    ])
  })

  it('does not touch an environment that is already installed', async () => {
    const r = rig()
    const first = await ensureBuilderEnv(r.envDeps, DEFAULT_BUILDER_VERSION)
    r.installed.add(first)
    r.calls.length = 0
    const again = await ensureBuilderEnv(r.envDeps, DEFAULT_BUILDER_VERSION)
    expect(again).toBe(first)
    expect(r.calls).toEqual([])
  })

  it('refuses a version that is not a plain version number', async () => {
    const r = rig()
    for (const bad of ['', '1.2.3; rm -rf /', '../x', '1.2 --index-url=http://evil', 'latest']) {
      await expect(ensureBuilderEnv(r.envDeps, bad)).rejects.toThrow(/version/i)
    }
    expect(r.calls).toEqual([])
  })

  it('removes a half-built environment so the next start retries cleanly', async () => {
    const r = rig({
      run: async (_cmd, args) => {
        if (args.includes('pip')) throw new Error('pip failed')
      },
    })
    await expect(ensureBuilderEnv(r.envDeps, DEFAULT_BUILDER_VERSION)).rejects.toThrow('pip failed')
    expect(r.removed).toEqual([join('/data/builder/envs', DEFAULT_BUILDER_VERSION)])
  })

  it('says so when no managed Python is available', async () => {
    const r = rig({ ensurePython: async () => null })
    await expect(ensureBuilderEnv(r.envDeps, DEFAULT_BUILDER_VERSION)).rejects.toThrow(/python/i)
  })
})
