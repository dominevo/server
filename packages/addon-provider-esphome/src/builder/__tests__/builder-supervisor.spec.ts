import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureLogger, type LogLine } from '../../__tests__/fake-ctx.js'
import { buildBuilderArgs } from '../builder-args.js'
import {
  BuilderSupervisor,
  type BuilderChild,
  type BuilderSupervisorDeps,
} from '../builder-supervisor.js'

class FakeChild implements BuilderChild {
  readonly pid = 4242
  killed: NodeJS.Signals[] = []
  private handlers: Array<(code: number | null) => void> = []
  exited = false
  kill(signal: NodeJS.Signals): void {
    this.killed.push(signal)
    this.exit(null)
  }
  onExit(handler: (code: number | null) => void): void {
    this.handlers.push(handler)
  }
  exit(code: number | null): void {
    if (this.exited) return
    this.exited = true
    for (const h of this.handlers) h(code)
  }
}

interface SpawnRecord {
  readonly cmd: string
  readonly args: readonly string[]
  readonly secretsMode: number | null
  readonly secretsBody: string | null
  readonly runDirMode: number
  readonly child: FakeChild
}

describe('BuilderSupervisor', () => {
  let root: string
  let configDir: string
  let runDir: string
  let spawns: SpawnRecord[]
  let logs: LogLine[]
  let storedSecrets: string
  let secretWrites: string[]

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'esp-sup-'))
    configDir = join(root, 'config')
    runDir = join(root, 'run')
    mkdirSync(configDir, { recursive: true })
    spawns = []
    logs = []
    storedSecrets = 'wifi_password: hunter2\n'
    secretWrites = []
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(root, { recursive: true, force: true })
  })

  const secretsPath = (): string => join(configDir, 'secrets.yaml')

  function make(over: Partial<BuilderSupervisorDeps> = {}): BuilderSupervisor {
    const deps: BuilderSupervisorDeps = {
      configDir,
      runDir,
      settings: async () => ({ version: '1.2.3', idleMs: 60_000 }),
      ensureEnv: async (version) => `/envs/${version}/bin/esphome-device-builder`,
      secrets: {
        read: async () => storedSecrets,
        write: async (content) => {
          secretWrites.push(content)
          storedSecrets = content
        },
      },
      spawn: (cmd, args) => {
        const child = new FakeChild()
        const body = existsSync(secretsPath()) ? readFileSync(secretsPath(), 'utf8') : null
        spawns.push({
          cmd,
          args,
          secretsMode: existsSync(secretsPath()) ? statSync(secretsPath()).mode & 0o777 : null,
          secretsBody: body,
          runDirMode: statSync(runDir).mode & 0o777,
          child,
        })
        return child
      },
      waitReady: async () => undefined,
      logger: captureLogger(logs),
      ...over,
    }
    return new BuilderSupervisor(deps)
  }

  it('spawns the pinned builder on a socket inside a 0700 directory, never a port', async () => {
    const previous = process.umask(0o000)
    const sup = make()
    let socketPath: string
    try {
      socketPath = await sup.ensureRunning()
    } finally {
      process.umask(previous)
    }
    expect(spawns).toHaveLength(1)
    const spawned = spawns[0]
    expect(spawned?.cmd).toBe('/envs/1.2.3/bin/esphome-device-builder')
    expect(spawned?.args).toEqual(buildBuilderArgs({ configDir, socketPath }))
    expect(socketPath.startsWith(runDir)).toBe(true)
    expect(spawned?.runDirMode).toBe(0o700)
    expect(spawned?.args).not.toContain('--port')
  })

  it('has secrets.yaml on disk, owner-only, BEFORE the child is spawned', async () => {
    const sup = make()
    await sup.ensureRunning()
    expect(spawns[0]?.secretsMode).toBe(0o600)
    expect(spawns[0]?.secretsBody).toBe('wifi_password: hunter2\n')
  })

  it('removes secrets.yaml when the child exits', async () => {
    const sup = make()
    await sup.ensureRunning()
    expect(existsSync(secretsPath())).toBe(true)
    spawns[0]?.child.exit(0)
    expect(existsSync(secretsPath())).toBe(false)
    expect(secretWrites).toEqual([])
  })

  it('keeps an edit made inside the builder: written back to the keychain before removal', async () => {
    const sup = make()
    await sup.ensureRunning()
    writeFileSync(secretsPath(), 'wifi_password: changed\n')
    spawns[0]?.child.exit(0)
    await vi.waitFor(() => expect(secretWrites).toEqual(['wifi_password: changed\n']))
    expect(existsSync(secretsPath())).toBe(false)
  })

  it('a start that fails leaves no secrets file behind and no child, and can be retried', async () => {
    let fail = true
    const sup = make({
      waitReady: async () => {
        if (fail) throw new Error('socket never appeared')
      },
    })
    await expect(sup.ensureRunning()).rejects.toThrow('socket never appeared')
    expect(existsSync(secretsPath())).toBe(false)
    expect(spawns[0]?.child.killed.length).toBeGreaterThan(0)
    fail = false
    await expect(sup.ensureRunning()).resolves.toContain(runDir)
    expect(spawns).toHaveLength(2)
  })

  it('starts once for concurrent first requests, and reuses the running child', async () => {
    const sup = make()
    const [a, b] = await Promise.all([sup.ensureRunning(), sup.ensureRunning()])
    expect(a).toBe(b)
    await sup.ensureRunning()
    expect(spawns).toHaveLength(1)
  })

  it('starts again on the next request after the child died', async () => {
    const sup = make()
    await sup.ensureRunning()
    spawns[0]?.child.exit(1)
    await sup.ensureRunning()
    expect(spawns).toHaveLength(2)
  })

  describe('idle stop', () => {
    it('stops an idle builder and removes secrets.yaml', async () => {
      vi.useFakeTimers()
      const sup = make()
      await sup.ensureRunning()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(spawns[0]?.child.killed).toEqual(['SIGTERM'])
      expect(existsSync(secretsPath())).toBe(false)
    })

    it('never stops while a socket is open (compile, upload, log stream)', async () => {
      vi.useFakeTimers()
      const sup = make()
      await sup.ensureRunning()
      const release = sup.begin('socket')
      await vi.advanceTimersByTimeAsync(60_000 * 20)
      expect(spawns[0]?.child.killed).toEqual([])
      expect(existsSync(secretsPath())).toBe(true)
      release()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(spawns[0]?.child.killed).toEqual(['SIGTERM'])
    })

    it('never stops while a request is in flight', async () => {
      vi.useFakeTimers()
      const sup = make()
      await sup.ensureRunning()
      const release = sup.begin('request')
      await vi.advanceTimersByTimeAsync(60_000 * 5)
      expect(spawns[0]?.child.killed).toEqual([])
      release()
    })
  })

  it('shutdown stops the child and removes secrets.yaml', async () => {
    const sup = make()
    await sup.ensureRunning()
    await sup.shutdown()
    expect(spawns[0]?.child.killed).toEqual(['SIGTERM'])
    expect(existsSync(secretsPath())).toBe(false)
  })

  it('logs the start and the stop', async () => {
    const sup = make()
    await sup.ensureRunning()
    await sup.shutdown()
    const messages = logs.map((l) => l.message)
    expect(messages.some((m) => m.toLowerCase().includes('builder started'))).toBe(true)
    expect(messages.some((m) => m.toLowerCase().includes('builder stopped'))).toBe(true)
  })
})
