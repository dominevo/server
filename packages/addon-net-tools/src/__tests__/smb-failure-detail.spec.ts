import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { failedStepMeta } from '../hub/failed-step-meta.js'
import { createReachProvider } from '../reach/reach-provider.js'
import { createShareBackendRegistry, refusalLogMeta } from '../reach/share-backend.js'
import { createSmbShareBackend } from '../reach/smb.js'
import { createSmbWorker, type SpawnWorker, type WorkerProcess } from '../reach/smb-worker.js'

const PASSWORD = 'pw-sentinel-77c1'
const route = {
  protocol: 'smb' as const,
  connection: {
    protocol: 'smb' as const,
    target: { address: '192.0.2.10', port: 445, share: 'media' },
    signIn: { username: 'alice', password: PASSWORD },
    signing: 'required' as const,
    encryption: 'if-offered' as const,
    minDialect: 'SMB2' as const,
  },
}

interface Line {
  readonly level: string
  readonly message: string
  readonly meta: Record<string, unknown> | undefined
}

function recordingLogger(lines: Line[]): IScopedLogger {
  const at =
    (level: string) =>
    (message: string, ctx?: { meta?: Record<string, unknown> }): void => {
      lines.push({ level, message, meta: ctx?.meta })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** A child that ends as scripted: a spawn error, or a close after some stdout / stderr text. */
function scripted(script: {
  readonly error?: string
  readonly stdout?: string
  readonly stderr?: string
  readonly code?: number
}): SpawnWorker {
  return () => {
    const child = new EventEmitter() as EventEmitter & WorkerProcess
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    Object.assign(child, { stdin, stdout, stderr, kill: () => true })
    queueMicrotask(() => {
      if (script.error !== undefined) {
        child.emit('error', new Error(script.error))
        return
      }
      if (script.stdout !== undefined) stdout.write(script.stdout)
      if (script.stderr !== undefined) stderr.write(script.stderr)
      stdout.end()
      stderr.end()
      setImmediate(() => child.emit('close', script.code ?? 1))
    })
    return child
  }
}

async function probeLogged(spawn: SpawnWorker) {
  const lines: Line[] = []
  const reach = createReachProvider({
    logger: recordingLogger(lines),
    peerBytes: undefined,
    backends: createShareBackendRegistry([
      createSmbShareBackend(
        createSmbWorker({
          pythonPath: '/py/bin/python3',
          scriptPath: '/p/w.py',
          spawnWorker: spawn,
        }),
      ),
    ]),
  })
  const result = await reach.shareProbe({ route })
  const warn = lines.find((l) => l.level === 'warn' && l.message.includes('probe'))
  return { result, warn, all: JSON.stringify(lines) }
}

describe('an SMB failure names what failed, in the answer and in the log', () => {
  it('a worker that cannot start is WORKER_SPAWN, with the interpreter and the cause', async () => {
    const { result, warn, all } = await probeLogged(
      scripted({ error: `spawn /py/bin/python3 ENOENT ${PASSWORD}` }),
    )
    expect(result).toMatchObject({ kind: 'refused', reason: 'failed' })
    expect(warn?.meta).toMatchObject({
      outcome: 'failed',
      status: 'WORKER_SPAWN',
      detail: expect.stringContaining('/py/bin/python3'),
    })
    expect(all).not.toContain(PASSWORD)
  })

  it('a worker that dies on a missing library is WORKER_IMPORT, not a sign-in failure', async () => {
    const { warn } = await probeLogged(
      scripted({
        stderr: `Traceback (most recent call last):\nModuleNotFoundError: No module named 'smbclient'\n`,
      }),
    )
    expect(warn?.meta).toMatchObject({
      status: 'WORKER_IMPORT',
      detail: expect.stringContaining("No module named 'smbclient'"),
    })
    expect(warn?.meta?.['reason']).toBe('failed')
  })

  it('a non-JSON and an unknown-shape answer are WORKER_PROTOCOL, scrubbed', async () => {
    const notJson = await probeLogged(scripted({ stdout: `oops ${PASSWORD}\n`, code: 0 }))
    expect(notJson.warn?.meta).toMatchObject({ status: 'WORKER_PROTOCOL' })
    expect(notJson.all).not.toContain(PASSWORD)
    const shape = await probeLogged(scripted({ stdout: '{"hello":1}\n', code: 0 }))
    expect(shape.warn?.meta).toMatchObject({
      status: 'WORKER_PROTOCOL',
      detail: expect.stringContaining('unknown shape'),
    })
  })

  it('scrubs the password before cutting, so a secret straddling the cut leaves no prefix', async () => {
    const line = `${'x'.repeat(115)}${PASSWORD}\n`
    const { warn, all } = await probeLogged(scripted({ stdout: line, code: 0 }))
    expect(warn?.meta).toMatchObject({ status: 'WORKER_PROTOCOL' })
    expect(all).not.toContain(PASSWORD.slice(0, 5))
  })

  it('a server refusal keeps its NT status in the log', async () => {
    const { warn } = await probeLogged(
      scripted({
        stdout: `${JSON.stringify({ ok: false, reason: 'failed', detail: 'boom', status: 'BAD_NETWORK_NAME' })}\n`,
        code: 0,
      }),
    )
    expect(warn?.meta).toMatchObject({
      detail: expect.stringContaining('boom'),
      status: 'BAD_NETWORK_NAME',
    })
  })

  it('the connection test log carries the failing step words', () => {
    const meta = failedStepMeta([
      {
        step: 'reach',
        outcome: 'ok',
        reason: null,
        detail: null,
        latencyMs: 3,
        hostKey: null,
      },
      {
        step: 'sign-in',
        outcome: 'failed',
        reason: 'failed',
        detail: 'the SMB client library does not import: x [WORKER_IMPORT]',
        latencyMs: null,
        hostKey: null,
      },
    ])
    expect(meta).toMatchObject({
      failedStep: 'sign-in',
      reason: 'failed',
      status: 'WORKER_IMPORT',
    })
    expect(failedStepMeta([])).toEqual({})
  })

  it('refusalLogMeta on a bare detail has no status, and none invented from prose', () => {
    expect(refusalLogMeta({ reason: 'failed', detail: 'disk full' })).toEqual({
      reason: 'failed',
      detail: 'disk full',
    })
    expect(refusalLogMeta({ reason: 'unreachable' })).toEqual({ reason: 'unreachable' })
    expect(refusalLogMeta({ detail: 'x [not a status]' })).toEqual({
      reason: 'refused',
      detail: 'x [not a status]',
    })
  })
})
