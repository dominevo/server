/**
 * The work the bus hands to the addon, where a spec can wait for it.
 *
 * `wireSubscriptions` dispatches every async handler fire-and-forget (`void deps.onX(...)`), so a
 * spec that emits an event has nothing to await. Yielding a number of turns is a guess that a
 * loaded machine outlasts: the assertion then runs before the work, or the work outlives the test
 * and throws into the next one. Here each handler's promise is caught on its way in, and
 * {@link BusWork.settled} waits for the work itself.
 */
import { afterEach, beforeEach, vi } from 'vitest'
import * as wiring from '../runtime/wire-subscriptions.js'

export interface BusWork {
  /**
   * Resolves when every handler the bus called so far has ENDED, and those they caused in turn.
   * Rejects with the error of one that threw, so it fails the test that caused it and not a later
   * one.
   */
  settled(): Promise<void>
  /** How many handlers the bus called since the test began. */
  readonly handled: number
}

type AsyncHandler<Args extends readonly unknown[]> = (...args: Args) => Promise<void>

/** A {@link BusWork} whose watch on `wireSubscriptions` is still in place. */
export interface BusWatch extends BusWork {
  /** Puts the real `wireSubscriptions` back. The addons wired so far stay watched. */
  release(): void
}

/** Watches the bus work of every addon wired from here until {@link BusWatch.release}. */
export function watchBusWork(): BusWatch {
  let work: readonly Promise<void>[] = []
  const wire = wiring.wireSubscriptions
  const watched =
    <Args extends readonly unknown[]>(handler: AsyncHandler<Args>): AsyncHandler<Args> =>
    (...args) => {
      const run = handler(...args)
      work = [...work, run]
      return run
    }

  const spy = vi.spyOn(wiring, 'wireSubscriptions').mockImplementation((deps) =>
    wire({
      ...deps,
      onInferenceResult: watched(deps.onInferenceResult),
      onAudioResult: watched(deps.onAudioResult),
      onMotionAnalysis: watched(deps.onMotionAnalysis),
      onOnboardMotion: watched(deps.onOnboardMotion),
      onSensorStateChanged: watched(deps.onSensorStateChanged),
    }),
  )

  return {
    async settled() {
      // A handler may emit, and the bus then calls another: until none is new.
      for (let seen = 0; seen < work.length; ) {
        const pending = work.slice(seen)
        seen = work.length
        await Promise.all(pending)
      }
    },
    get handled() {
      return work.length
    },
    release() {
      spy.mockRestore()
    },
  }
}

/**
 * Watches the bus work of every test of the file it is called in. Call it once, at the top of the
 * SPEC file: `settled()` goes before each assertion that depends on an emit, and before
 * `shutdown()`. Never call it at the top of a helper module: spec files share loaded modules
 * (`vitest.isolation.ts`), so its hooks would only be registered for the first file that imports
 * the helper. A helper uses {@link watchBusWork}.
 */
export function useBusWork(): BusWork {
  let watch: BusWatch | null = null
  const current = (): BusWatch => {
    if (watch === null) throw new Error('useBusWork: no test is running')
    return watch
  }

  beforeEach(() => {
    watch = watchBusWork()
  })

  afterEach(() => {
    watch?.release()
    watch = null
  })

  return {
    settled: () => current().settled(),
    get handled() {
      return current().handled
    },
  }
}
