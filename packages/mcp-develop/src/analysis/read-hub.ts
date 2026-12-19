/**
 * The hub as the analysis tools see it: one read-only call, `path` plus input.
 * Behind it is the shared `dominevo login` session (`connectHub`), the same
 * chain the track-review tools use; no write method is ever issued through it.
 */
import { connectHub, type HubClient, type HubTransport } from '@dominevo/develop'

export interface ReadHub {
  query(path: string, input?: unknown): Promise<unknown>
}

export function readHubOver(client: HubClient): ReadHub {
  return { query: (path, input) => client.call('GET', path, input) }
}

export interface ReadHubOptions {
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly sessionDir?: string
  readonly transport?: HubTransport
  readonly workspaceRoot?: string
}

const REMEDY = 'Run `dominevo login <host>` (an admin account reads logs and notification history).'

/** One lazily-resolved hub per process; a failed connection is asked again next time. */
export function createReadHubProvider(options: ReadHubOptions = {}): () => Promise<ReadHub> {
  let pending: Promise<ReadHub> | undefined
  return () => {
    pending ??= connectHub({
      workspaceRoot: options.workspaceRoot ?? process.cwd(),
      env: options.env ?? process.env,
      ...(options.sessionDir !== undefined ? { sessionDir: options.sessionDir } : {}),
      ...(options.transport !== undefined ? { transport: options.transport } : {}),
    }).then(
      (connection) => readHubOver(connection.client),
      (err: unknown) => {
        pending = undefined
        const message = err instanceof Error ? err.message : String(err)
        throw new Error(`${message}\n${REMEDY}`)
      },
    )
    return pending
  }
}
