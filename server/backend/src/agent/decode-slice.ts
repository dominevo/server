import type { HwAccelResolution, IKernelHwAccel, IScopedLogger } from '@dominevo/types'

/** The decode half of the agent status: the backend this node decodes with and its DRI node. */
export interface DecodeSlice {
  readonly hwaccel: string
  readonly driDevice: string | null
}

export interface DecodeSliceOptions {
  readonly resolver: IKernelHwAccel
  readonly logger: IScopedLogger
  /** Bound on the read (the first one may run nvidia-smi / WMI). */
  readonly timeoutMs: number
  /** The DRI render node when this process sees it, else `null`. */
  readonly driDevice: () => string | null
}

/**
 * The decode slice, or `undefined` when the resolver did not answer in time or
 * failed. Unknown is never reported as `software`: the status omits the slice
 * (the UI shows "—") and the reason is logged, so a slow probe does not read as
 * "this node decodes in software".
 */
export async function readDecodeSlice(
  options: DecodeSliceOptions,
): Promise<DecodeSlice | undefined> {
  const { resolver, logger, timeoutMs } = options
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs)
  })
  try {
    const answer: HwAccelResolution | 'timeout' = await Promise.race([
      resolver.resolve(null),
      timedOut,
    ])
    if (answer === 'timeout') {
      logger.warn(
        `agent status: the decode backend probe did not answer within ${timeoutMs} ms — decode reported unknown`,
      )
      return undefined
    }
    return { hwaccel: answer.preferred[0] ?? 'software', driDevice: options.driDevice() }
  } catch (err) {
    logger.warn(
      `agent status: the decode backend probe failed (${err instanceof Error ? err.message : String(err)}) — decode reported unknown`,
    )
    return undefined
  } finally {
    if (timer) clearTimeout(timer)
  }
}
