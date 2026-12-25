import type { Client, SFTPWrapper } from 'ssh2'

/** Longest a save or a listing may take once signed in: a save holds back the next one of the same file. */
export const SFTP_DEADLINE_MS = 60_000

export interface BoundedWork<T> {
  readonly deadlineMs: number
  /** `watch` the file channel too: it can end while the connection stays. */
  readonly run: (watch: (sftp: Pick<SFTPWrapper, 'once'>) => void) => Promise<T>
  /**
   * The answer when nobody will hear the machine's. Asked at the moment of the loss, before `run` goes on
   * with the failed calls. A request already sent may still take effect.
   */
  readonly lost: (why: string) => T
}

/**
 * Run work on a signed-in connection until it answers, the connection ends or the time is up. `ssh2` fails or
 * forgets the calls of a connection that ended, so what the work says after that is not the machine's answer.
 * The connection is ended on every exit.
 */
export function withinDeadline<T>(
  client: Pick<Client, 'once' | 'end' | 'destroy'>,
  { deadlineMs, run, lost }: BoundedWork<T>,
): Promise<T> {
  return new Promise((resolve) => {
    let settled = false
    const settle = (answer: () => T, hangUp: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(answer())
      hangUp()
    }
    const lose = (why: string): void =>
      settle(
        () => lost(why),
        () => client.destroy(),
      )
    const gone = (): void => lose('the connection was lost')
    // not-a-state-poll: the deadline of one operation
    const timer = setTimeout(
      () => lose(`the machine did not answer within ${deadlineMs / 1000}s`),
      deadlineMs,
    )
    client.once('close', gone)
    run((sftp) => {
      sftp.once('end', gone)
      sftp.once('close', gone)
    }).then(
      (value) =>
        settle(
          () => value,
          () => client.end(),
        ),
      (err: unknown) => lose(err instanceof Error ? err.message : String(err)),
    )
  })
}
