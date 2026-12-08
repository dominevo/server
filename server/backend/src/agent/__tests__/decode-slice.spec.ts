import type { IKernelHwAccel, IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readDecodeSlice } from '../decode-slice.js'

function warnLogger(lines: string[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: (message) => lines.push(message),
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

function resolverOf(resolve: IKernelHwAccel['resolve']): IKernelHwAccel {
  return { resolve }
}

describe('the agent status decode slice', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('reports the first backend the resolver offers', async () => {
    const slice = await readDecodeSlice({
      resolver: resolverOf(async () => ({ preferred: ['vaapi'], rationale: 'x' })),
      logger: warnLogger([]),
      timeoutMs: 8_000,
      driDevice: () => '/dev/dri/renderD128',
    })
    expect(slice).toEqual({ hwaccel: 'vaapi', driDevice: '/dev/dri/renderD128' })
  })

  it('a resolver that does not answer in time yields NO slice (unknown, not software) and a warn', async () => {
    const lines: string[] = []
    const pending = readDecodeSlice({
      resolver: resolverOf(() => new Promise(() => {})),
      logger: warnLogger(lines),
      timeoutMs: 8_000,
      driDevice: () => null,
    })
    await vi.advanceTimersByTimeAsync(8_000)
    expect(await pending).toBeUndefined()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('did not answer within 8000 ms')
  })

  it('a failing resolver yields no slice and names the error', async () => {
    const lines: string[] = []
    const slice = await readDecodeSlice({
      resolver: resolverOf(async () => {
        throw new Error('nvidia-smi hung')
      }),
      logger: warnLogger(lines),
      timeoutMs: 8_000,
      driDevice: () => null,
    })
    expect(slice).toBeUndefined()
    expect(lines[0]).toContain('nvidia-smi hung')
  })
})
