import { createHash } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { PassThrough } from 'node:stream'
import type { SpawnWorker, WorkerProcess } from '../reach/smb-worker.js'

/** The time every file of the fake share has. */
export const MODIFIED_AT = 1_700_000_000_000

/** What the fake worker saw: the argv and the first stdin line of every child it started. */
export interface SpawnRecord {
  readonly command: string
  readonly args: readonly string[]
  readonly header: Readonly<Record<string, unknown>>
  readonly killed: boolean
}

export interface FakeSmbOptions {
  /** A refusal to answer for one operation (and, optionally, one path). */
  readonly refuse?: (op: string, req: Readonly<Record<string, unknown>>) => FakeRefusal | null
  /** Text the child prints on stderr that is NOT an event (the scrub must hide the password in it). */
  readonly noise?: string
  /** A read child that exits without the final event, after this many bytes. */
  readonly crashReadAfter?: number
  /** A write child that exits without the final event, after this many bytes. */
  readonly crashWriteAfter?: number
  readonly chunk?: number
  /** A save child stops right after telling this stage: it answers nothing, or its process ends. */
  readonly stopSaveAt?: {
    readonly stage: 'staging' | 'staged' | 'written' | 'placed'
    readonly how: 'hang' | 'exit'
  }
  /** A save child cannot remove its temporary copy. */
  readonly keepsCopy?: boolean
}

export interface FakeRefusal {
  readonly reason: string
  readonly detail: string
  readonly status?: string
}

export interface FakeSmb {
  readonly spawn: SpawnWorker
  readonly files: Map<string, Buffer>
  readonly dirs: Set<string>
  readonly spawns: SpawnRecord[]
  /** Bytes a read child pushed into stdout (before the consumer took them). */
  readonly produced: { total: number }
  /** Children that are still running. */
  readonly alive: () => number
  /** Operations a child ran, in order. */
  readonly ops: string[]
}

/** The child process: an emitter with three pipes and a kill. */
class FakeChild extends EventEmitter implements WorkerProcess {
  constructor(
    readonly stdin: PassThrough,
    readonly stdout: PassThrough,
    readonly stderr: PassThrough,
    private readonly onKill: () => void,
  ) {
    super()
  }
  kill(): boolean {
    this.onKill()
    return true
  }
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

const norm = (path: string): string => {
  const parts = path.split('/').filter((p) => p !== '' && p !== '.')
  return `/${parts.join('/')}`
}
const parentOf = (path: string): string => norm(path.split('/').slice(0, -1).join('/'))
const baseOf = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? ''

/**
 * A worker double: speaks the same line protocol as `python/smb_worker.py` over an in-memory
 * tree, so the Node side is proven without Python or a server. It keeps no state of its own
 * between children (like the real worker), only the shared tree.
 */
export function fakeSmb(
  initial: Readonly<Record<string, string>> = {},
  options: FakeSmbOptions = {},
): FakeSmb {
  const files = new Map<string, Buffer>()
  const dirs = new Set<string>(['/'])
  for (const [path, body] of Object.entries(initial)) {
    const at = norm(path)
    files.set(at, Buffer.from(body))
    for (let p = parentOf(at); p !== '/'; p = parentOf(p)) dirs.add(p)
  }
  const spawns: SpawnRecord[] = []
  const ops: string[] = []
  const produced = { total: 0 }
  let running = 0
  const chunk = options.chunk ?? 16 * 1024

  const spawn: SpawnWorker = (command, args) => {
    const stdin = new PassThrough()
    const stdout = new PassThrough({ highWaterMark: chunk })
    const stderr = new PassThrough()
    let closed = false
    let killed = false
    const record: { -readonly [K in keyof SpawnRecord]: SpawnRecord[K] } = {
      command,
      args,
      header: {},
      killed: false,
    }
    spawns.push(record)
    running += 1
    const close = (code: number): void => {
      if (closed) return
      closed = true
      running -= 1
      stdout.end()
      stderr.end()
      setImmediate(() => child.emit('close', code))
    }
    const child = new FakeChild(stdin, stdout, stderr, () => {
      killed = true
      record.killed = true
      stdin.destroy()
      close(137)
    })
    /** The request line. The input is paused on it, so no byte behind it is missed; whoever reads on resumes. */
    function readHeader(): Promise<{ header: Record<string, unknown>; rest: Buffer }> {
      return new Promise((resolve) => {
        let buffered = Buffer.alloc(0)
        const take = (data: Buffer): void => {
          buffered = Buffer.concat([buffered, data])
          const at = buffered.indexOf(10)
          if (at < 0) return
          stdin.pause()
          stdin.off('data', take)
          resolve({
            header: JSON.parse(buffered.subarray(0, at).toString('utf8')),
            rest: buffered.subarray(at + 1),
          })
        }
        stdin.on('data', take)
      })
    }
    const event = (body: Record<string, unknown>): void => {
      stderr.write(`@@ ${JSON.stringify(body)}\n`)
    }
    const answer = (body: Record<string, unknown>): void => {
      stdout.write(`${JSON.stringify(body)}\n`)
    }
    async function run(): Promise<void> {
      try {
        const { header, rest } = await readHeader()
        Object.assign(record.header, header)
        const op = String(header['op'])
        ops.push(op)
        if (options.noise !== undefined) stderr.write(`${options.noise}\n`)
        const refusal = options.refuse?.(op, header) ?? null
        const transfer = op === 'read' || op === 'write'
        if (refusal !== null) {
          const body = { ok: false, ...refusal }
          if (transfer) event(body)
          else answer(body)
          return close(transfer ? 1 : 0)
        }
        if (op === 'read') return await read(header)
        if (op === 'write') return await write(header, rest)
        if (op === 'save') return await save(header, rest)
        return shortOp(op, header)
      } catch {
        return close(1)
      }
    }
    const fail = (reason: string, detail: string, status?: string): void => {
      answer({ ok: false, reason, detail, ...(status === undefined ? {} : { status }) })
      close(0)
    }
    function shortOp(op: string, req: Record<string, unknown>): void {
      const path = typeof req['path'] === 'string' ? norm(req['path']) : ''
      switch (op) {
        case 'probe':
          answer({ ok: true })
          return close(0)
        case 'list': {
          if (!dirs.has(path))
            return fail('not-found', 'no such file or folder', 'OBJECT_NAME_NOT_FOUND')
          const entries: Record<string, unknown>[] = []
          for (const [p, body] of files)
            if (parentOf(p) === path)
              entries.push({
                name: baseOf(p),
                kind: 'file',
                size: body.length,
                modifiedAt: 1,
                permissions: null,
              })
          for (const d of dirs)
            if (d !== '/' && parentOf(d) === path)
              entries.push({
                name: baseOf(d),
                kind: 'folder',
                size: null,
                modifiedAt: null,
                permissions: null,
              })
          answer({ ok: true, entries })
          return close(0)
        }
        case 'stat': {
          if (dirs.has(path)) return fail('not-a-file', 'not a regular file', 'FILE_IS_A_DIRECTORY')
          const body = files.get(path)
          if (body === undefined)
            return fail('not-found', 'no such file or folder', 'OBJECT_NAME_NOT_FOUND')
          answer({
            ok: true,
            name: baseOf(path),
            size: body.length,
            modifiedAt: MODIFIED_AT,
            writable: req['checkWrite'] === true ? 'yes' : 'unknown',
          })
          return close(0)
        }
        case 'exists':
          answer({ ok: true, exists: files.has(path) || dirs.has(path) })
          return close(0)
        case 'mkdir':
          if (files.has(path) || dirs.has(path))
            return fail('exists', 'that name is already taken', 'OBJECT_NAME_COLLISION')
          dirs.add(path)
          answer({ ok: true })
          return close(0)
        case 'rename':
        case 'replace': {
          const from = norm(String(req['from']))
          const to = norm(String(req['to']))
          const body = files.get(from)
          if (body === undefined)
            return fail('not-found', 'no such file or folder', 'OBJECT_NAME_NOT_FOUND')
          if (op === 'rename' && (files.has(to) || dirs.has(to)))
            return fail('exists', 'that name is already taken', 'OBJECT_NAME_COLLISION')
          files.delete(from)
          files.set(to, body)
          answer({ ok: true })
          return close(0)
        }
        case 'remove': {
          if (files.delete(path)) {
            answer({ ok: true })
            return close(0)
          }
          if (!dirs.has(path))
            return fail('not-found', 'no such file or folder', 'OBJECT_NAME_NOT_FOUND')
          const inside = (p: string): boolean => p.startsWith(`${path}/`)
          const hasContent = [...files.keys(), ...dirs].some(inside)
          if (hasContent && req['recursive'] !== true)
            return fail(
              'failed',
              'DIRECTORY_NOT_EMPTY: the folder has content',
              'DIRECTORY_NOT_EMPTY',
            )
          for (const p of [...files.keys()]) if (inside(p)) files.delete(p)
          for (const d of [...dirs]) if (d === path || inside(d)) dirs.delete(d)
          answer({ ok: true })
          return close(0)
        }
        default:
          return fail('failed', `unknown operation ${op}`)
      }
    }
    /** The outcomes of the worker's save; what it does on the wire is proven against the worker itself. */
    async function save(req: Record<string, unknown>, first: Buffer): Promise<void> {
      const chunks = [first]
      for await (const data of stdin) chunks.push(Buffer.from(data))
      const body = Buffer.concat(chunks)
      if (body.length !== req['bytes']) return fail('failed', 'the text did not arrive whole')
      const path = norm(String(req['path']))
      const now = files.get(path)
      const creating = req['expectSha256'] === null
      if (creating && now !== undefined) return fail('exists', 'already exists')
      if (!creating && (now === undefined || sha256(now) !== req['expectSha256'])) {
        const current =
          now === undefined
            ? null
            : { sha256: sha256(now), size: now.length, modifiedAt: MODIFIED_AT }
        answer({ ok: true, outcome: 'changed', current })
        return close(0)
      }
      const part = norm(String(req['part']))
      for (const stage of ['staging', 'staged', 'written', 'placed'] as const) {
        // Making a file moves the copy; writing one leaves it to be removed.
        if (stage === 'written' && creating) continue
        if (stage === 'placed' && options.keepsCopy === true) continue
        event({ event: stage })
        if (stage === 'written' || stage === 'placed') files.set(path, body)
        if (stage === 'placed') files.delete(part)
        else files.set(part, body)
        if (options.stopSaveAt?.stage !== stage) continue
        if (options.stopSaveAt.how === 'exit') close(1)
        return
      }
      answer({
        ok: true,
        outcome: 'saved',
        sha256: sha256(body),
        size: body.length,
        modifiedAt: MODIFIED_AT,
        created: creating,
        leftover: options.keepsCopy === true ? String(req['part']) : null,
      })
      close(0)
    }
    async function read(req: Record<string, unknown>): Promise<void> {
      const path = norm(String(req['path']))
      if (dirs.has(path)) {
        event({ ok: false, reason: 'not-a-file', detail: 'not a regular file' })
        return close(1)
      }
      const whole = files.get(path)
      const start = Number(req['start'] ?? 0)
      const body = whole?.subarray(start, start + Number(req['length'] ?? whole.length))
      if (whole === undefined || body === undefined) {
        event({ ok: false, reason: 'not-found', detail: 'no such file or folder' })
        return close(1)
      }
      event({ event: 'opened', size: whole.length })
      let at = 0
      while (at < body.length && !killed) {
        if (options.crashReadAfter !== undefined && at >= options.crashReadAfter) return close(1)
        const next = body.subarray(at, at + chunk)
        at += next.length
        produced.total += next.length
        if (!stdout.write(next)) await once(stdout, 'drain').catch(() => undefined)
      }
      if (killed) return
      event({ ok: true, bytes: body.length })
      close(0)
    }
    async function write(req: Record<string, unknown>, first: Buffer): Promise<void> {
      const target = norm(String(req['target']))
      const part = norm(String(req['path']))
      if (req['mode'] === 'create' && (files.has(target) || dirs.has(target))) {
        event({ ok: false, reason: 'exists', detail: `${baseOf(target)} already exists` })
        return close(1)
      }
      if (dirs.has(target)) {
        event({ ok: false, reason: 'failed', detail: `${baseOf(target)} is a folder` })
        return close(1)
      }
      files.delete(part)
      files.set(part, Buffer.alloc(0))
      event({ event: 'opened' })
      let written = 0
      const take = (data: Buffer): void => {
        files.set(part, Buffer.concat([files.get(part) ?? Buffer.alloc(0), data]))
        written += data.length
      }
      if (first.length > 0) take(first)
      await new Promise<void>((resolve) => {
        stdin.on('data', (data: Buffer) => {
          take(data)
          if (options.crashWriteAfter !== undefined && written >= options.crashWriteAfter) {
            stdin.destroy()
            resolve()
          }
        })
        stdin.once('end', resolve)
        stdin.once('close', resolve)
        stdin.resume()
      })
      if (killed) return
      if (options.crashWriteAfter !== undefined && written >= options.crashWriteAfter)
        return close(1)
      event({ ok: true, bytes: written })
      close(0)
    }
    void run()
    return child
  }
  return { spawn, files, dirs, spawns, produced, alive: () => running, ops }
}
