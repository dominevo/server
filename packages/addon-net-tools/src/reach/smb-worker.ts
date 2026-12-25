import { spawn as nodeSpawn } from 'node:child_process'
import { PassThrough, type Readable, type Writable } from 'node:stream'
import type {
  NetReachSignIn,
  NetSmbEncryption,
  NetSmbMinDialect,
  NetSmbSigning,
} from '@dominevo/types'
import { z } from 'zod'
import type { ByteSpan } from './sftp.js'

/**
 * The Node side of `python/smb_worker.py`: ONE short-lived child per operation (a crashed worker
 * is a refusal, never a wedged node). The first stdin line is a JSON request that carries the
 * sign-in; nothing secret is ever in argv or the environment, and the worker's stderr is
 * scrubbed of the password before any of it is logged or put in a refusal.
 *
 * Short operations answer one JSON line on stdout. A transfer moves raw bytes on stdout (read) or
 * stdin (write) and reports on stderr in `@@ <json>` lines: the file is open, then the outcome.
 */

const SHORT_OP_TIMEOUT_MS = 90_000
const STDERR_TAIL = 300
const MAX_STDERR_BYTES = 16 * 1024
const EVENT_PREFIX = '@@ '

/** What one worker process is, narrowed to what is used; a spec supplies a fake. */
export interface WorkerProcess {
  readonly stdin: Writable
  readonly stdout: Readable
  readonly stderr: Readable
  on(event: 'close', listener: (code: number | null) => void): unknown
  on(event: 'error', listener: (err: Error) => void): unknown
  kill(signal?: NodeJS.Signals): boolean
}

/** Start `command` with `args`; the environment is inherited and no secret is passed to it. */
export type SpawnWorker = (command: string, args: readonly string[]) => WorkerProcess

export const spawnPythonWorker: SpawnWorker = (command, args) =>
  nodeSpawn(command, [...args], { stdio: 'pipe', windowsHide: true })

/** Where and as whom one request connects. */
export interface SmbWorkerConnection {
  readonly address: string
  readonly port: number
  /** `null`: session setup only (no tree connect). */
  readonly share: string | null
  readonly signIn: NetReachSignIn
  readonly signing: NetSmbSigning
  readonly encryption: NetSmbEncryption
  readonly minDialect: NetSmbMinDialect
}

/** The refusal reasons a worker answers with. */
export const WorkerRefusalReasonSchema = z.enum([
  'unreachable',
  'sign-in-failed',
  'not-found',
  'not-a-file',
  'denied',
  'exists',
  'failed',
])
export type WorkerRefusalReason = z.infer<typeof WorkerRefusalReasonSchema>

const RefusalBodySchema = z.object({
  ok: z.literal(false),
  reason: WorkerRefusalReasonSchema,
  detail: z.string(),
  /** The NT status the server answered, when there was one. */
  status: z.string().optional(),
})

/** A refusal the worker (or its absence) produced. */
export interface WorkerRefusal {
  readonly kind: 'refused'
  readonly reason: WorkerRefusalReason
  readonly detail: string
  readonly status?: string
  /** The last stage a save told. */
  readonly stage?: SaveStage
}

const EventSchema = z.union([
  z.object({
    event: z.literal('opened'),
    size: z.number().int().nonnegative().optional(),
  }),
  z.object({ ok: z.literal(true), bytes: z.number().int().nonnegative() }),
  RefusalBodySchema,
])
type WorkerEvent = z.infer<typeof EventSchema>

/**
 * How far a save got, told while it runs: a temporary copy may exist (`staging`), it is whole and the file is
 * being written (`staged`), or neither any more (`clear`). Or the text is whole in its place, with the copy
 * perhaps still there (`written`) or gone (`placed`).
 */
const StageEventSchema = z.object({
  event: z.enum(['staging', 'staged', 'clear', 'written', 'placed']),
})
export type SaveStage = z.infer<typeof StageEventSchema>['event']

/** What a request asks; every field beyond the connection is the operation's own. */
export type SmbRequest =
  | { readonly op: 'list' | 'exists' | 'mkdir'; readonly path: string }
  | {
      readonly op: 'stat'
      readonly path: string
      readonly checkRead: boolean
      readonly checkWrite: boolean
    }
  | {
      /** The text follows the request line on stdin. */
      readonly op: 'save'
      readonly path: string
      /** The name of the temporary copy, beside `path`. */
      readonly part: string
      readonly bytes: number
      /** The hash the file must still have; `null`: nothing may have the name. */
      readonly expectSha256: string | null
      readonly maxBytes: number
    }
  | {
      readonly op: 'remove'
      readonly path: string
      readonly recursive: boolean
    }
  | {
      readonly op: 'rename' | 'replace'
      readonly from: string
      readonly to: string
    }
  | { readonly op: 'probe' }
  | {
      readonly op: 'read'
      readonly path: string
      /** Part of the file; both absent: all of it. */
      readonly start?: number
      readonly length?: number
    }
  | {
      readonly op: 'write'
      /** The file the bytes go to (the `.part`). */
      readonly path: string
      /** The name the part will be committed to. */
      readonly target: string
      readonly mode: 'create' | 'replace'
    }

export interface SmbWorkerDeps {
  readonly pythonPath: string
  readonly scriptPath: string
  readonly spawnWorker?: SpawnWorker
  readonly shortOpTimeoutMs?: number
}

const refusal = (reason: WorkerRefusalReason, detail: string, status?: string): WorkerRefusal => ({
  kind: 'refused',
  reason,
  detail,
  ...(status === undefined ? {} : { status }),
})

/** A short operation answered `ok`; `body` is the whole JSON object for the caller to parse. */
export type SmbShortResult =
  | {
      readonly kind: 'answer'
      readonly body: Readonly<Record<string, unknown>>
    }
  | WorkerRefusal

export type SmbReadOpen =
  | {
      readonly kind: 'stream'
      readonly stream: Readable
      readonly size: number
      readonly close: () => void
    }
  | WorkerRefusal

/** A running upload: the sink, and what the worker said once the sink ended. */
export type SmbWriteOpen =
  | {
      readonly kind: 'stream'
      readonly stream: Writable
      /** Settles when the worker has closed the file (`null`) or said why it could not. */
      readonly finished: () => Promise<WorkerRefusal | null>
      /** Stops the worker and waits for it to be gone. Safe to call twice. */
      readonly stop: () => Promise<void>
    }
  | WorkerRefusal

export interface SmbWorker {
  /** `body` follows the request line on the worker's stdin. */
  call(conn: SmbWorkerConnection, request: SmbRequest, body?: Buffer): Promise<SmbShortResult>
  openRead(conn: SmbWorkerConnection, path: string, span?: ByteSpan): Promise<SmbReadOpen>
  openWrite(
    conn: SmbWorkerConnection,
    request: Extract<SmbRequest, { op: 'write' }>,
  ): Promise<SmbWriteOpen>
}

/**
 * The `status` a refusal carries when the worker PROCESS failed, not the server: told apart in the
 * log from an NT status (`LOGON_FAILURE`) so a missing library never reads as a wrong password.
 */
export const WORKER_STATUS = {
  spawn: 'WORKER_SPAWN',
  import: 'WORKER_IMPORT',
  protocol: 'WORKER_PROTOCOL',
  exit: 'WORKER_EXIT',
} as const

const IMPORT_FAILURE = /ModuleNotFoundError|ImportError|No module named/

interface Closed {
  readonly spawnError: string | null
  readonly code: number | null
  readonly outcome: WorkerEvent | null
  readonly tail: string
}

interface Launched {
  readonly child: WorkerProcess
  /** Masks this connection's password in any text that leaves the worker. */
  readonly scrub: (text: string) => string
  /** The first event the worker reported, or `null` when it closed without one. */
  readonly first: Promise<WorkerEvent | null>
  readonly closed: Promise<Closed>
  readonly stage: () => SaveStage | undefined
}

/** SMB needs a user name and a password; a key-only identity is refused before anything starts. */
export function signInRefusal(signIn: NetReachSignIn): WorkerRefusal | null {
  return signIn.password === undefined || signIn.password === ''
    ? refusal('sign-in-failed', 'SMB needs a password: this sign-in has none')
    : null
}

export function createSmbWorker(deps: SmbWorkerDeps): SmbWorker {
  const spawnWorker = deps.spawnWorker ?? spawnPythonWorker
  const timeoutMs = deps.shortOpTimeoutMs ?? SHORT_OP_TIMEOUT_MS

  const launch = (conn: SmbWorkerConnection, request: SmbRequest): Launched => {
    const secret = conn.signIn.password ?? ''
    const scrub = (text: string): string => (secret === '' ? text : text.split(secret).join('***'))
    const child = spawnWorker(deps.pythonPath, [deps.scriptPath])
    let stderrBuffer = ''
    let tail = ''
    let outcome: WorkerEvent | null = null
    let resolveFirst: (event: WorkerEvent | null) => void = () => undefined
    let firstSeen = false
    let stage: SaveStage | undefined
    const first = new Promise<WorkerEvent | null>((resolve) => {
      resolveFirst = resolve
    })
    const seen = (event: WorkerEvent | null): void => {
      if (firstSeen) return
      firstSeen = true
      resolveFirst(event)
    }
    const acceptLine = (line: string): void => {
      if (!line.startsWith(EVENT_PREFIX)) {
        if (line.trim() !== '') tail = scrub(`${tail}${line}\n`).slice(-STDERR_TAIL)
        return
      }
      let json: unknown
      try {
        json = JSON.parse(line.slice(EVENT_PREFIX.length))
      } catch {
        return
      }
      const staged = StageEventSchema.safeParse(json)
      if (staged.success) {
        stage = staged.data.event
        return
      }
      const parsed = EventSchema.safeParse(json)
      if (!parsed.success) return
      if ('ok' in parsed.data) outcome = parsed.data
      seen(parsed.data)
    }
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuffer = (stderrBuffer + chunk.toString('utf8')).slice(-MAX_STDERR_BYTES)
      const lines = stderrBuffer.split('\n')
      stderrBuffer = lines.pop() ?? ''
      for (const line of lines) acceptLine(line)
    })
    child.stdin.on('error', () => undefined)
    const closed = new Promise<Closed>((resolve) => {
      let done = false
      const end = (code: number | null, spawnError: string | null): void => {
        if (done) return
        done = true
        if (stderrBuffer !== '') acceptLine(stderrBuffer)
        seen(null)
        resolve({
          spawnError,
          code,
          outcome,
          tail: scrub(tail).slice(-STDERR_TAIL),
        })
      }
      child.on('close', (code) => end(code, null))
      child.on('error', (err) => end(null, scrub(err.message)))
    })
    const { signIn, ...rest } = conn
    child.stdin.write(
      `${JSON.stringify({
        ...request,
        address: rest.address,
        port: rest.port,
        share: rest.share,
        username: signIn.username,
        password: signIn.password,
        signing: rest.signing,
        encryption: rest.encryption,
        minDialect: rest.minDialect,
      })}\n`,
    )
    return { child, first, closed, scrub, stage: () => stage }
  }

  const exitedWithout = (closed: Closed): WorkerRefusal => {
    if (closed.spawnError !== null)
      return refusal(
        'failed',
        `the SMB worker could not start (${deps.pythonPath}): ${closed.spawnError}`,
        WORKER_STATUS.spawn,
      )
    const output = closed.tail.trim() || 'no output'
    if (IMPORT_FAILURE.test(closed.tail))
      return refusal(
        'failed',
        `the SMB client library does not import: ${output}`,
        WORKER_STATUS.import,
      )
    return refusal(
      'failed',
      `the SMB worker exited (${closed.code ?? 'no code'}) without an answer: ${output}`,
      WORKER_STATUS.exit,
    )
  }

  /** Defence in depth: the worker scrubs its own text, and the node masks the password again. */
  const refusalOf = (event: WorkerEvent, scrub: (text: string) => string): WorkerRefusal | null =>
    'ok' in event && event.ok === false
      ? refusal(event.reason, scrub(event.detail), event.status)
      : null

  return {
    call: async (conn, request, body) => {
      const noSignIn = signInRefusal(conn.signIn)
      if (noSignIn !== null) return noSignIn
      const { child, closed, scrub, stage } = launch(conn, request)
      const staged = (r: WorkerRefusal): WorkerRefusal => {
        const reached = stage()
        return reached === undefined ? r : { ...r, stage: reached }
      }
      let stdout = ''
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8')
      })
      if (body === undefined) child.stdin.end()
      else child.stdin.end(body)
      let timedOut = false
      // not-a-state-poll: the deadline of one worker operation
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, timeoutMs)
      const done = await closed
      clearTimeout(timer)
      if (timedOut)
        return staged(
          refusal('unreachable', `the SMB server did not answer within ${timeoutMs / 1000}s`),
        )
      const line = stdout.split('\n').find((l) => l.trim() !== '')
      if (line === undefined) return staged(exitedWithout(done))
      let json: unknown
      try {
        json = JSON.parse(line)
      } catch {
        return staged(
          refusal(
            'failed',
            `the SMB worker answered something that is not JSON: ${scrub(line).slice(0, 120)}`,
            WORKER_STATUS.protocol,
          ),
        )
      }
      const failed = RefusalBodySchema.safeParse(json)
      if (failed.success)
        return staged(refusal(failed.data.reason, scrub(failed.data.detail), failed.data.status))
      const answered = z.looseObject({ ok: z.literal(true) }).safeParse(json)
      if (!answered.success)
        return staged(
          refusal(
            'failed',
            `the SMB worker answered an unknown shape: ${scrub(line).slice(0, 120)}`,
            WORKER_STATUS.protocol,
          ),
        )
      return { kind: 'answer', body: answered.data }
    },
    openRead: async (conn, path, span) => {
      const noSignIn = signInRefusal(conn.signIn)
      if (noSignIn !== null) return noSignIn
      const { child, first, closed, scrub } = launch(conn, {
        op: 'read',
        path,
        ...span,
      })
      child.stdin.end()
      const head = await first
      if (head === null) return exitedWithout(await closed)
      const refused = refusalOf(head, scrub)
      if (refused !== null) {
        await closed
        return refused
      }
      if (!('event' in head)) return refusal('failed', 'the SMB worker did not open the file')
      const out = new PassThrough()
      child.stdout.pipe(out, { end: false })
      let abandoned = false
      void closed.then((done) => {
        if (abandoned) return
        const result = done.outcome
        if (result !== null && 'ok' in result && result.ok) out.end()
        else
          out.destroy(
            new Error(
              result !== null && 'ok' in result && !result.ok
                ? scrub(result.detail)
                : exitedWithout(done).detail,
            ),
          )
      })
      return {
        kind: 'stream',
        stream: out,
        size: head.size ?? 0,
        close: () => {
          // The consumer walked away: the kill is not a failure to report on the stream.
          abandoned = true
          child.kill('SIGKILL')
          out.destroy()
        },
      }
    },
    openWrite: async (conn, request) => {
      const noSignIn = signInRefusal(conn.signIn)
      if (noSignIn !== null) return noSignIn
      const { child, first, closed, scrub } = launch(conn, request)
      const head = await first
      if (head === null) return exitedWithout(await closed)
      const refused = refusalOf(head, scrub)
      if (refused !== null) {
        child.stdin.end()
        await closed
        return refused
      }
      return {
        kind: 'stream',
        stream: child.stdin,
        finished: async () => {
          const done = await closed
          const result = done.outcome
          if (result === null) return exitedWithout(done)
          return 'ok' in result && result.ok ? null : refusalOf(result, scrub)
        },
        stop: async () => {
          child.kill('SIGKILL')
          await closed
        },
      }
    },
  }
}
