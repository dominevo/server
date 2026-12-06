import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import type { BuilderChild } from './builder-supervisor.js'

export interface SpawnBuilderOptions {
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
}

/**
 * The real child. It is NOT detached: it stays in the addon runner's process group and is reaped
 * with it (D668). stdin is closed; the secrets travel by file, never by argv or environment.
 */
export function spawnBuilderChild(
  cmd: string,
  args: readonly string[],
  options: SpawnBuilderOptions,
): BuilderChild {
  const child = spawn(cmd, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return {
    pid: child.pid,
    kill: (signal) => {
      child.kill(signal)
    },
    onExit: (handler) => {
      child.once('exit', (code) => handler(code))
      child.once('error', () => handler(null))
    },
    onLine: (handler) => {
      for (const stream of [child.stdout, child.stderr]) {
        let pending = ''
        stream.setEncoding('utf8')
        stream.on('data', (chunk: string) => {
          const lines = (pending + chunk).split('\n')
          pending = lines.pop() ?? ''
          for (const line of lines) if (line.length > 0) handler(line)
        })
      }
    },
  }
}

const READY_POLL_MS = 250
const READY_TIMEOUT_MS = 90_000

/** Resolves once something accepts connections on the socket; rejects after the timeout. */
export async function waitForSocket(
  socketPath: string,
  timeoutMs: number = READY_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = connect(socketPath)
      s.once('connect', () => {
        s.destroy()
        resolve(true)
      })
      s.once('error', () => resolve(false))
    })
    if (ok) return
    if (Date.now() >= deadline) throw new Error('the builder did not open its socket in time')
    await new Promise((r) => setTimeout(r, READY_POLL_MS))
  }
}
