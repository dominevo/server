import { type ChildProcess, spawn } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import type { EgressLogger } from './egress-logger.js'
import { redactSecrets, renderWireproxyConfig, type WireguardMaterial } from './wireproxy-config.js'

export interface SupervisorState {
  readonly ready: boolean
  readonly error?: string
  /** No further restart will be attempted. */
  readonly terminal?: boolean
}

export interface SupervisorOptions {
  readonly name: string
  readonly binaryPath: string
  /** Arguments placed before `-c <config>` (specs run a script through node). */
  readonly binaryArgs?: readonly string[]
  /** Extra environment for the child; the base is only PATH, never the app's secrets. */
  readonly env?: Readonly<Record<string, string>>
  readonly tmpRoot?: string
  readonly logger: EgressLogger
  readonly onState: (state: SupervisorState) => void
  /** Restarts allowed after the first launch; past it the failure is terminal. */
  readonly maxRestarts?: number
  readonly backoffBaseMs?: number
  readonly backoffCapMs?: number
  readonly startupTimeoutMs?: number
  readonly healthIntervalMs?: number
  /** A child healthy for this long clears the restart count. */
  readonly stableAfterMs?: number
  readonly probe?: (port: number) => Promise<boolean>
  /** Gap before the confirming probe: the child must be alive and answering twice. */
  readonly readyConfirmMs?: number
}

/** Restart delay: base * 2^attempt, capped. */
export function backoffDelayMs(attempt: number, baseMs: number, capMs: number): number {
  return Math.min(capMs, baseMs * 2 ** Math.min(attempt, 30))
}

/** SOCKS5 greeting: proves the child is listening and speaking SOCKS on loopback. */
export function socksHandshakeProbe(port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect(port, '127.0.0.1')
    const done = (ok: boolean): void => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(2000, () => done(false))
    socket.once('connect', () => socket.write(Buffer.from([5, 1, 0])))
    socket.once('data', (d) => done(d[0] === 5 && d[1] === 0))
    socket.once('error', () => done(false))
  })
}

function freePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type HealthOutcome =
  | { readonly kind: 'up' }
  | { readonly kind: 'gone'; readonly reason: string }
  | { readonly kind: 'timeout' }

/**
 * Runs one `wireproxy` child per WireGuard route: SOCKS5 on 127.0.0.1:<port>. The config (with the
 * private key) goes through a 0600 temp file that is deleted as soon as the child is listening,
 * never env or argv. A fresh port per launch: the route's FRONT keeps the stable port.
 */
export class WireproxySupervisor {
  private child: ChildProcess | undefined
  private stopped = false
  private currentPort: number | undefined
  private readonly firstOutcome: Promise<SupervisorState>
  private resolveFirst: (s: SupervisorState) => void = () => undefined
  private firstSettled = false
  private wake: (() => void) | undefined
  private loop: Promise<void> | undefined

  constructor(
    private readonly material: WireguardMaterial,
    private readonly opts: SupervisorOptions,
  ) {
    this.firstOutcome = new Promise<SupervisorState>((resolve) => {
      this.resolveFirst = resolve
    })
  }

  get port(): number | undefined {
    return this.currentPort
  }

  /** Launch and wait for the first outcome (healthy, or the first failure). */
  start(): Promise<SupervisorState> {
    if (!this.loop) {
      this.loop = this.supervise().finally(() => {
        // Stopped before the first outcome: do not leave the caller waiting forever.
        if (!this.firstSettled) {
          this.firstSettled = true
          this.resolveFirst({ ready: false, error: 'stopped' })
        }
      })
    }
    return this.firstOutcome
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.wake?.()
    await this.killChild()
    await this.loop?.catch(() => undefined)
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private emit(state: SupervisorState): void {
    if (!this.firstSettled) {
      this.firstSettled = true
      this.resolveFirst(state)
    }
    this.opts.onState(state)
  }

  private safe(text: string): string {
    return redactSecrets(text, [this.material.privateKey])
  }

  private async supervise(): Promise<void> {
    const max = this.opts.maxRestarts ?? 5
    const base = this.opts.backoffBaseMs ?? 1000
    const cap = this.opts.backoffCapMs ?? 30_000
    const stableAfter = this.opts.stableAfterMs ?? 60_000
    let failures = 0

    while (!this.stopped) {
      // A fresh port per launch: a dead child's port may already belong to someone else.
      const port = await freePort()
      this.currentPort = port
      const outcome = await this.runOnce(port)
      if (this.stopped) return
      failures = outcome.healthyForMs >= stableAfter ? 1 : failures + 1
      this.emit({ ready: false, error: outcome.reason })
      if (failures > max) {
        const error = `wireproxy for "${this.opts.name}" keeps failing (${failures} attempts), giving up: ${outcome.reason}`
        this.opts.logger.error(error)
        this.emit({ ready: false, error, terminal: true })
        return
      }
      const delay = backoffDelayMs(failures - 1, base, cap)
      this.opts.logger.warn(
        `wireproxy for "${this.opts.name}" stopped (${outcome.reason}); restarting in ${delay} ms`,
      )
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay)
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      this.wake = undefined
    }
  }

  /** One launch: resolves when the child is gone, with how long it was healthy. */
  private async runOnce(port: number): Promise<{ reason: string; healthyForMs: number }> {
    let dir: string | undefined
    if (this.stopped) return { reason: 'stopped', healthyForMs: 0 }
    try {
      const root = this.opts.tmpRoot ?? os.tmpdir()
      await fs.mkdir(root, { recursive: true, mode: 0o700 })
      dir = await fs.mkdtemp(path.join(root, 'wp-'))
      const file = path.join(dir, 'wp.conf')
      await fs.writeFile(file, renderWireproxyConfig(this.material, port), {
        mode: 0o600,
        flag: 'wx',
      })
      // stop() may have landed while the config was being written: nothing must be spawned after it.
      if (this.stopped) return { reason: 'stopped', healthyForMs: 0 }

      const exited = new Promise<string>((resolve) => {
        let child: ChildProcess
        try {
          child = spawn(this.opts.binaryPath, [...(this.opts.binaryArgs ?? []), '-c', file], {
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...this.opts.env },
          })
        } catch (err: unknown) {
          resolve(`cannot start wireproxy: ${err instanceof Error ? err.message : String(err)}`)
          return
        }
        this.child = child
        const forward = (chunk: Buffer): void => {
          for (const line of chunk.toString('utf8').split('\n')) {
            // wireproxy is chatty at DEBUG (workers, keepalives): keep only the lines that name a problem.
            if (/error|fail|denied|refused|invalid/i.test(line)) {
              this.opts.logger.warn(`wireproxy[${this.opts.name}]: ${this.safe(line.trim())}`)
            }
          }
        }
        child.stdout?.on('data', forward)
        child.stderr?.on('data', forward)
        child.once('error', (err) =>
          resolve(`cannot run wireproxy (${this.opts.binaryPath}): ${err.message}`),
        )
        child.once('exit', (code, signal) =>
          resolve(`wireproxy exited (${signal ?? `code ${code}`})`),
        )
      })

      const probe = this.opts.probe ?? socksHandshakeProbe
      const healthy = await this.waitHealthy(port, probe, exited)
      // The child has parsed its config by now: the key leaves the disk.
      await fs.rm(dir, { recursive: true, force: true })
      dir = undefined

      if (healthy.kind === 'gone') return { reason: healthy.reason, healthyForMs: 0 }
      if (healthy.kind === 'timeout') {
        await this.killChild()
        return { reason: 'wireproxy did not start listening in time', healthyForMs: 0 }
      }
      const since = Date.now()
      this.emit({ ready: true })
      this.opts.logger.info(`WireGuard route "${this.opts.name}" is up on 127.0.0.1:${port}`)
      const reason = await this.watch(port, probe, exited)
      await this.killChild()
      return { reason, healthyForMs: Date.now() - since }
    } catch (err: unknown) {
      return {
        reason: this.safe(err instanceof Error ? err.message : String(err)),
        healthyForMs: 0,
      }
    } finally {
      // Whatever path led here, no child outlives its run.
      await this.killChild()
      if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async waitHealthy(
    port: number,
    probe: (p: number) => Promise<boolean>,
    exited: Promise<string>,
  ): Promise<HealthOutcome> {
    const deadline = Date.now() + (this.opts.startupTimeoutMs ?? 10_000)
    let gone: string | undefined
    void exited.then((r) => {
      gone = r
    })
    while (Date.now() < deadline) {
      if (gone) return { kind: 'gone', reason: this.safe(gone) }
      if (this.stopped) return { kind: 'gone', reason: 'stopped' }
      const answered = await probe(port)
      // An answer from something that is not our child (it died meanwhile) is no health.
      if (gone) return { kind: 'gone', reason: this.safe(gone) }
      if (answered) {
        // One answer can be luck (a port reused, a child dying): confirm after a pause.
        await Promise.race([sleep(this.opts.readyConfirmMs ?? 200), exited.then(() => undefined)])
        if (gone) return { kind: 'gone', reason: this.safe(gone) }
        if (this.stopped) return { kind: 'gone', reason: 'stopped' }
        if (await probe(port)) {
          if (gone) return { kind: 'gone', reason: this.safe(gone) }
          return { kind: 'up' }
        }
      }
      await Promise.race([sleep(50), exited.then(() => undefined)])
    }
    return gone ? { kind: 'gone', reason: this.safe(gone) } : { kind: 'timeout' }
  }

  /** Periodic health: two failed probes in a row, or the child dying, end the run. */
  private async watch(
    port: number,
    probe: (p: number) => Promise<boolean>,
    exited: Promise<string>,
  ): Promise<string> {
    const interval = this.opts.healthIntervalMs ?? 30_000
    let gone: string | undefined
    void exited.then((r) => {
      gone = r
    })
    let misses = 0
    while (!this.stopped) {
      await Promise.race([sleep(interval), exited.then(() => undefined)])
      if (gone) return this.safe(gone)
      if (this.stopped) return 'stopped'
      const answered = await probe(port)
      if (gone) return this.safe(gone)
      misses = answered ? 0 : misses + 1
      if (misses >= 2) return 'health probe failed twice'
    }
    return 'stopped'
  }

  private async killChild(): Promise<void> {
    const child = this.child
    this.child = undefined
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
      }, 3000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      child.kill('SIGTERM')
    })
  }
}

/**
 * Remove config directories a previous run left behind (a crash between writing the key and
 * deleting it). Only `wp-<6 chars>` directories holding nothing but `wp.conf` are touched.
 * Returns how many were removed.
 */
export async function sweepStaleWireproxyDirs(
  tmpRoot: string,
  opts: { readonly minAgeMs?: number; readonly uid?: number } = {},
): Promise<number> {
  const minAgeMs = opts.minAgeMs ?? 60_000
  const uid = opts.uid ?? process.getuid?.()
  let removed = 0
  let names: string[]
  try {
    names = await fs.readdir(tmpRoot)
  } catch {
    return 0
  }
  for (const name of names) {
    if (!/^wp-[A-Za-z0-9]{6}$/.test(name)) continue
    const dir = path.join(tmpRoot, name)
    try {
      const st = await fs.stat(dir)
      // A younger directory may belong to a launch in progress; a foreign one is not ours to delete.
      // mtime has sub-millisecond precision and can sit just ahead of Date.now(): clamp the age at 0.
      if (Math.max(0, Date.now() - st.mtimeMs) < minAgeMs) continue
      if (uid !== undefined && st.uid !== uid) continue
      const entries = await fs.readdir(dir)
      if (entries.some((e) => e !== 'wp.conf')) continue
      await fs.rm(dir, { recursive: true, force: true })
      removed += 1
    } catch {
      // Not a directory or already gone.
    }
  }
  return removed
}
