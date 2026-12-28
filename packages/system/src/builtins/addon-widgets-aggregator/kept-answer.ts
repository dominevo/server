/**
 * One answer for every caller: callers that arrive while it is built share the build, and it is kept
 * for `keepMs` counted from the start of the build, so nothing in it is older than that. A build
 * that fails is not kept: the next call builds again.
 */
export interface KeptAnswer<T> {
  read(): Promise<T>
  /** Forget it. A build that is running answers those who wait for it and is not kept. */
  drop(): void
}

interface Build<T> {
  readonly answer: Promise<T>
  readonly startedAtMs: number
  readonly state: { settled: boolean }
}

export function keepAnswer<T>(build: () => Promise<T>, keepMs: number): KeptAnswer<T> {
  let current: Build<T> | null = null

  const start = (): Promise<T> => {
    const started: Build<T> = {
      startedAtMs: Date.now(),
      answer: build(),
      state: { settled: false },
    }
    current = started
    started.answer.then(
      () => {
        started.state.settled = true
      },
      () => {
        if (current === started) current = null
      },
    )
    return started.answer
  }

  return {
    read() {
      if (current === null) return start()
      const isOld = Date.now() - current.startedAtMs >= keepMs
      return current.state.settled && isOld ? start() : current.answer
    },
    drop() {
      current = null
    },
  }
}
