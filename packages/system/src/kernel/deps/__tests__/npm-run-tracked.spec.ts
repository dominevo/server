/**
 * `runNpm` and `execSystemNpm` are how the node starts npm. Both must run the
 * child inside `trackNpmChild` (the count the cache cleanup waits on) and on
 * the node's own cache. A spawn outside the count is an install the cleanup
 * cannot see.
 */
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface ExecCall {
  readonly command: string
  readonly args: readonly string[]
  readonly env: NodeJS.ProcessEnv | undefined
  /** Children of the node in flight when this one was started. */
  readonly tracked: number
}

type ExecCallback = (err: Error | null, out?: { stdout: string; stderr: string }) => void

const seen = vi.hoisted(() => ({ calls: [] as ExecCall[], inFlight: 0, contexts: [] as unknown[] }))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return {
    ...actual,
    execFile: (
      command: string,
      args: readonly string[],
      options: { readonly env?: NodeJS.ProcessEnv },
      cb: ExecCallback,
    ) => {
      seen.calls.push({ command, args, env: options.env, tracked: seen.inFlight })
      cb(null, { stdout: 'ok', stderr: '' })
      return undefined
    },
  }
})

vi.mock('../npm-cache.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../npm-cache.js')>()
  return {
    ...actual,
    trackNpmChild: async <T>(ctx: unknown, run: () => Promise<T>): Promise<T> => {
      seen.contexts.push(ctx)
      seen.inFlight += 1
      try {
        return await run()
      } finally {
        seen.inFlight -= 1
      }
    },
  }
})

import { resolveNodeNpmCacheDir } from '../npm-cache.js'
import { __clearNpmInvocationCacheForTests, execSystemNpm, runNpm } from '../npm-command.js'

const logger: IScopedLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

describe('how the node starts npm', () => {
  beforeEach(() => {
    seen.calls.length = 0
    seen.contexts.length = 0
    __clearNpmInvocationCacheForTests()
  })

  it('runNpm runs its child inside trackNpmChild, on the node cache', async () => {
    const out = await runNpm(['install', '--omit=dev'], {
      cacheDir: path.join('/tmp', 'bootstrap'),
      logger,
      cwd: '/tmp',
    })

    expect(out.stdout).toBe('ok')
    const install = seen.calls.find((call) => call.args.includes('install'))
    expect(install?.tracked).toBe(1)
    expect(install?.env?.['npm_config_cache']).toBe(resolveNodeNpmCacheDir())
    expect(seen.contexts).toEqual([{ args: ['install', '--omit=dev'], logger }])
  })

  it('execSystemNpm runs npm and npx the same way', async () => {
    await execSystemNpm('npm', ['view', 'x', 'version'], { timeout: 1000, logger })
    await execSystemNpm('npx', ['--yes', 'tool'], { timeout: 1000, logger })

    expect(seen.calls.map((call) => [call.command, call.tracked])).toEqual([
      ['npm', 1],
      ['npx', 1],
    ])
    for (const call of seen.calls) {
      expect(call.env?.['npm_config_cache']).toBe(resolveNodeNpmCacheDir())
    }
    // An npx child is counted but is never the reason for a cleanup.
    expect(seen.contexts).toEqual([
      { args: ['view', 'x', 'version'], logger },
      { args: ['exec', '--yes', 'tool'], logger },
    ])
  })
})
