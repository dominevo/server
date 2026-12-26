/**
 * The run the test chat and the people's chat share: the provider is told to stop however the run
 * ends, and a slow reader slows the model instead of filling memory.
 */
import { describe, expect, it } from 'vitest'
import {
  type ModelStreamBounds,
  type ModelStreamDeps,
  runModelStream,
  type StreamChunk,
} from '../stream/model-stream.js'

const BOUNDS: ModelStreamBounds = {
  connectTimeoutMs: 1000,
  firstTokenTimeoutMs: 1000,
  idleTimeoutMs: 20,
}

interface Watched {
  readonly deps: ModelStreamDeps
  readonly signals: AbortSignal[]
  readonly pulled: string[]
}

/** A model that says `pieces` and then hangs, whatever it is told. */
function watched(pieces: readonly string[]): Watched {
  const signals: AbortSignal[] = []
  const pulled: string[] = []
  return {
    signals,
    pulled,
    deps: {
      now: () => Date.now(),
      open: async (opts) => {
        signals.push(opts.signal)
        return {
          kind: 'open',
          chunks: (async function* (): AsyncGenerator<StreamChunk> {
            for (const text of pieces) {
              pulled.push(text)
              yield { kind: 'token', text }
            }
            await new Promise<never>(() => undefined)
          })(),
        }
      },
    },
  }
}

describe('runModelStream', () => {
  it('a caller that has enough stops the model', async () => {
    const m = watched(['one', 'two'])
    const end = await runModelStream(
      m.deps,
      BOUNDS,
      { onText: () => 'stop' },
      new AbortController().signal,
    )
    expect(end).toEqual({ kind: 'stopped' })
    expect(m.signals.map((s) => s.aborted)).toEqual([true])
  })

  it('a stream that stalls is told to stop, not only given up on', async () => {
    const m = watched(['one'])
    const end = await runModelStream(
      m.deps,
      BOUNDS,
      { onText: () => undefined },
      new AbortController().signal,
    )
    expect(end).toEqual({ kind: 'idle-timeout', timeoutMs: 20 })
    expect(m.signals.map((s) => s.aborted)).toEqual([true])
  })

  it('pulls no further piece while the reader still holds the last one', async () => {
    const m = watched(['one', 'two', 'three'])
    const leaving = new AbortController()
    const run = runModelStream(
      m.deps,
      BOUNDS,
      { onText: () => new Promise<void>(() => undefined) },
      leaving.signal,
    )
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(m.pulled).toEqual(['one'])
    leaving.abort()
    expect(await run).toEqual({ kind: 'aborted', sawFirstToken: true })
  })
})
