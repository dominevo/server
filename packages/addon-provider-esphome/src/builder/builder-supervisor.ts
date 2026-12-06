import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import { BuilderActivity, type BuilderActivityKind } from './builder-activity.js'
import { buildBuilderArgs } from './builder-args.js'
import { removeSecretsFile, secretsFilePath, writeSecretsFile } from './builder-secrets-file.js'

const SOCKET_NAME = 'b.sock'
/** How long a SIGTERM may take before the child is killed outright. */
const STOP_GRACE_MS = 5_000

/** The part of a child process the supervisor needs, so a spec never starts one. */
export interface BuilderChild {
  readonly pid: number | undefined
  kill(signal: NodeJS.Signals): void
  onExit(handler: (code: number | null) => void): void
  /** Each line the child writes, stdout and stderr. */
  onLine?(handler: (line: string) => void): void
}

export interface BuilderSettings {
  readonly version: string
  readonly idleMs: number
}

/** The keychain-held `secrets.yaml`, read at each start and written back when the builder edited it. */
export interface BuilderSecretsStore {
  read(): Promise<string>
  write(content: string): Promise<void>
}

export interface BuilderSupervisorDeps {
  readonly configDir: string
  /** A 0700 directory that holds the socket; it is the access control (D1134). */
  readonly runDir: string
  readonly settings: () => Promise<BuilderSettings>
  readonly ensureEnv: (version: string) => Promise<string>
  readonly secrets: BuilderSecretsStore
  readonly spawn: (cmd: string, args: readonly string[]) => BuilderChild
  readonly waitReady: (socketPath: string) => Promise<void>
  readonly logger: IScopedLogger
}

interface Run {
  readonly child: BuilderChild
  readonly socketPath: string
  readonly version: string
  readonly exited: Promise<void>
}

/**
 * The one builder child of this addon (D1134): started on the first request, stopped after an idle
 * period with nothing open, and never left holding `secrets.yaml`. The child is not detached, so it
 * stays in the runner's process group and is reaped with it (D668).
 */
export class BuilderSupervisor {
  private run: Run | null = null
  private starting: Promise<string> | null = null
  private readonly activity: BuilderActivity

  constructor(private readonly deps: BuilderSupervisorDeps) {
    this.activity = new BuilderActivity({
      idleMs: () => this.idleMs,
      onIdle: () => {
        void this.stop('idle')
      },
    })
  }

  private idleMs = 600_000

  /** Mark a socket or request open; the builder is not stopped while any is. Returns the release. */
  begin(kind: BuilderActivityKind): () => void {
    return this.activity.begin(kind)
  }

  /** The socket the builder listens on, starting it first when it is not running. */
  ensureRunning(): Promise<string> {
    if (this.run !== null) return Promise.resolve(this.run.socketPath)
    if (this.starting !== null) return this.starting
    const starting = this.start().finally(() => {
      this.starting = null
    })
    this.starting = starting
    return starting
  }

  async shutdown(): Promise<void> {
    this.activity.stop()
    if (this.starting !== null) await this.starting.catch(() => undefined)
    await this.stop('shutdown')
  }

  private async start(): Promise<string> {
    const { deps } = this
    const settings = await deps.settings()
    this.idleMs = settings.idleMs
    const bin = await deps.ensureEnv(settings.version)
    const secrets = await deps.secrets.read()

    mkdirSync(deps.runDir, { recursive: true, mode: 0o700 })
    chmodSync(deps.runDir, 0o700)
    mkdirSync(deps.configDir, { recursive: true })
    const socketPath = join(deps.runDir, SOCKET_NAME)
    rmSync(socketPath, { force: true })

    writeSecretsFile(deps.configDir, secrets)
    let child: BuilderChild
    try {
      child = deps.spawn(bin, buildBuilderArgs({ configDir: deps.configDir, socketPath }))
    } catch (err) {
      removeSecretsFile(deps.configDir)
      throw err
    }
    const run = this.track(child, socketPath, settings.version, secrets)
    try {
      await deps.waitReady(socketPath)
    } catch (err) {
      deps.logger.warn('ESPHome Builder did not become ready', {
        tags: { addonId: 'provider-esphome' },
        meta: { error: errMsg(err), version: settings.version },
      })
      child.kill('SIGTERM')
      removeSecretsFile(deps.configDir)
      throw err
    }
    this.run = run
    this.activity.arm()
    deps.logger.info('ESPHome Builder started', {
      tags: { addonId: 'provider-esphome' },
      meta: { version: settings.version, pid: child.pid },
    })
    return socketPath
  }

  private track(
    child: BuilderChild,
    socketPath: string,
    version: string,
    writtenSecrets: string,
  ): Run {
    let markExited: () => void = () => undefined
    const exited = new Promise<void>((resolve) => {
      markExited = resolve
    })
    const run: Run = { child, socketPath, version, exited }
    child.onLine?.((line) =>
      this.deps.logger.debug('ESPHome Builder output', {
        tags: { addonId: 'provider-esphome' },
        meta: { line },
      }),
    )
    child.onExit((code) => {
      if (this.run === run) this.run = null
      this.afterExit(writtenSecrets)
      this.deps.logger.info('ESPHome Builder stopped', {
        tags: { addonId: 'provider-esphome' },
        meta: { version, code },
      })
      markExited()
    })
    return run
  }

  /**
   * The builder lets the operator edit `secrets.yaml`; the file is the only place that edit lands,
   * so it goes back to the keychain before the file is removed. Reading and removing are
   * synchronous: when the child is gone the file is gone.
   */
  private afterExit(writtenSecrets: string): void {
    const file = secretsFilePath(this.deps.configDir)
    let current: string | null = null
    try {
      if (existsSync(file)) current = readFileSync(file, 'utf8')
    } catch (err) {
      this.deps.logger.warn('ESPHome Builder: secrets.yaml unreadable at exit', {
        tags: { addonId: 'provider-esphome' },
        meta: { error: errMsg(err) },
      })
    }
    removeSecretsFile(this.deps.configDir)
    if (current === null || current === writtenSecrets) return
    this.deps.secrets.write(current).catch((err: unknown) => {
      this.deps.logger.error('ESPHome Builder: could not keep the edited secrets.yaml', {
        tags: { addonId: 'provider-esphome' },
        meta: { error: errMsg(err) },
      })
    })
  }

  private async stop(reason: 'idle' | 'shutdown'): Promise<void> {
    const run = this.run
    if (run === null) return
    this.activity.stop()
    this.deps.logger.info('ESPHome Builder stopping', {
      tags: { addonId: 'provider-esphome' },
      meta: { reason, version: run.version },
    })
    run.child.kill('SIGTERM')
    const grace = setTimeout(() => run.child.kill('SIGKILL'), STOP_GRACE_MS)
    grace.unref()
    await run.exited
    clearTimeout(grace)
  }
}
