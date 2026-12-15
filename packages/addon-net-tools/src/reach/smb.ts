import { posix } from 'node:path'
import type {
  NetReachDoneResult,
  NetReachListResult,
  NetReachProbeResult,
  NetReachRefusal,
} from '@dominevo/types'
import { NetFileEntrySchema } from '@dominevo/types'
import { z } from 'zod'
import {
  type ShareBackend,
  type ShareConnection,
  type ShareFileStat,
  type ShareReadOpen,
  type ShareWriteOpen,
  type SmbConnection,
  connectionMismatch,
} from './share-backend.js'
import {
  type SmbRequest,
  type SmbWorker,
  type SmbWorkerConnection,
  type WorkerRefusal,
} from './smb-worker.js'
import { swapOver } from './swap-over.js'

/**
 * The refusal a worker answer becomes on the wire. The wire has no status field, so a status the
 * detail does not already name (an NT status, or a `WORKER_*` process failure) closes the detail
 * as `[STATUS]`; `refusalLogMeta` reads it back for the log.
 */
const toRefusal = (refusal: WorkerRefusal): NetReachRefusal => ({
  kind: 'refused',
  reason: refusal.reason,
  detail:
    refusal.status === undefined || refusal.detail.includes(refusal.status)
      ? refusal.detail
      : `${refusal.detail} [${refusal.status}]`,
})

/** The server states for which a rename-over is retried as the aside dance. */
const REPLACE_FALLBACK_STATUSES: ReadonlySet<string> = new Set([
  'ACCESS_DENIED',
  'SHARING_VIOLATION',
])

const ListAnswerSchema = z.object({ entries: z.array(NetFileEntrySchema) })
const StatAnswerSchema = z.object({
  name: z.string(),
  size: z.number().int().nonnegative(),
})
const ExistsAnswerSchema = z.object({ exists: z.boolean() })

/** The temporary name a staged write fills before it is committed. */
const partPathOf = (path: string): string => `${path}.part`

const connectionOf = (conn: SmbConnection): SmbWorkerConnection => ({
  address: conn.target.address,
  port: conn.target.port,
  share: conn.target.share,
  signIn: conn.signIn,
  signing: conn.signing,
  encryption: conn.encryption,
  minDialect: conn.minDialect,
})

/**
 * The SMB share backend: every operation is one short-lived worker process (D2). A write is
 * always staged: the bytes go to `<name>.part` (opened exclusively) and `commit` puts the part in
 * place, so a name that is taken is refused `exists` for `create`, and a failed `replace` leaves
 * the original as it was.
 */
export function createSmbShareBackend(worker: SmbWorker): ShareBackend {
  const onSmb = <T>(
    c: ShareConnection,
    run: (smb: SmbConnection, wc: SmbWorkerConnection) => Promise<T>,
  ): Promise<T | NetReachRefusal> =>
    c.protocol === 'smb' ? run(c, connectionOf(c)) : Promise.resolve(connectionMismatch('smb', c))

  /** A short operation that answers nothing but "done". */
  const done = async (
    wc: SmbWorkerConnection,
    request: SmbRequest,
  ): Promise<NetReachDoneResult> => {
    const result = await worker.call(wc, request)
    return result.kind === 'refused' ? toRefusal(result) : { kind: 'done' }
  }

  const exists = async (
    wc: SmbWorkerConnection,
    path: string,
  ): Promise<boolean | NetReachRefusal> => {
    const result = await worker.call(wc, { op: 'exists', path })
    if (result.kind === 'refused') return toRefusal(result)
    const parsed = ExistsAnswerSchema.safeParse(result.body)
    return parsed.success
      ? parsed.data.exists
      : {
          kind: 'refused',
          reason: 'failed',
          detail: 'the SMB worker answered an unknown shape',
        }
  }

  const stat = (c: ShareConnection, path: string): Promise<ShareFileStat> =>
    onSmb(c, async (_smb, wc): Promise<ShareFileStat> => {
      const result = await worker.call(wc, { op: 'stat', path })
      if (result.kind === 'refused') return toRefusal(result)
      const parsed = StatAnswerSchema.safeParse(result.body)
      if (!parsed.success)
        return {
          kind: 'refused',
          reason: 'failed',
          detail: 'the SMB worker answered an unknown shape',
        }
      return {
        kind: 'file',
        name: posix.basename(parsed.data.name),
        size: parsed.data.size,
      }
    })

  const openWrite: ShareBackend['openWrite'] = (c, path, mode, onLeftover) =>
    onSmb(c, async (_smb, wc): Promise<ShareWriteOpen> => {
      const part = partPathOf(path)
      const upload = await worker.openWrite(wc, {
        op: 'write',
        path: part,
        target: path,
        mode,
      })
      if (upload.kind === 'refused') return toRefusal(upload)
      let keepPart = false
      let stopped = false
      const stop = async (): Promise<void> => {
        if (stopped) return
        stopped = true
        await upload.stop()
      }
      return {
        kind: 'stream',
        stream: upload.stream,
        commit: async () => {
          const wrote = await upload.finished()
          if (wrote !== null) return toRefusal(wrote)
          if (mode === 'create') return done(wc, { op: 'rename', from: part, to: path })
          const atomic = await worker.call(wc, {
            op: 'replace',
            from: part,
            to: path,
          })
          if (atomic.kind !== 'refused') return { kind: 'done' }
          if (atomic.status === undefined || !REPLACE_FALLBACK_STATUSES.has(atomic.status))
            return toRefusal(atomic)
          // The server will not replace in one step: move the original aside, put the part in place.
          const swapped = await swapOver(
            {
              atomic: null,
              rename: async (from, to) => {
                const r = await done(wc, { op: 'rename', from, to })
                return r.kind === 'done' ? null : r
              },
              exists: (p) => exists(wc, p),
              unlink: async (p) => {
                const r = await done(wc, {
                  op: 'remove',
                  path: p,
                  recursive: false,
                })
                return r.kind === 'done' ? null : r
              },
            },
            part,
            path,
          )
          if (swapped.bothCopiesKept) keepPart = true
          if (swapped.leftover !== undefined) onLeftover?.(swapped.leftover)
          return swapped.result
        },
        discard: async () => {
          await stop()
          if (keepPart)
            return {
              kind: 'failed',
              detail: `the new copy is kept at ${part}`,
            }
          const removed = await worker.call(wc, {
            op: 'remove',
            path: part,
            recursive: false,
          })
          if (removed.kind === 'refused' && removed.reason !== 'not-found')
            return { kind: 'failed', detail: removed.detail }
          return { kind: 'removed' }
        },
        close: () => {
          void stop()
        },
      }
    })

  return {
    protocol: 'smb',
    list: (c, path) =>
      onSmb(c, async (_smb, wc): Promise<NetReachListResult> => {
        const result = await worker.call(wc, { op: 'list', path })
        if (result.kind === 'refused') return toRefusal(result)
        const parsed = ListAnswerSchema.safeParse(result.body)
        return parsed.success
          ? { kind: 'listed', path, entries: parsed.data.entries }
          : {
              kind: 'refused',
              reason: 'failed',
              detail: 'the SMB worker answered an unknown shape',
            }
      }),
    stat,
    openRead: (c, path) =>
      onSmb(c, async (_smb, wc): Promise<ShareReadOpen> => {
        const open = await worker.openRead(wc, path)
        return open.kind === 'refused'
          ? toRefusal(open)
          : { kind: 'stream', stream: open.stream, close: open.close }
      }),
    openWrite,
    mkdir: (c, path) => onSmb(c, (_smb, wc) => done(wc, { op: 'mkdir', path })),
    rename: (c, from, to) => onSmb(c, (_smb, wc) => done(wc, { op: 'rename', from, to })),
    remove: (c, path, options) =>
      onSmb(c, (_smb, wc) => done(wc, { op: 'remove', path, recursive: options.recursive })),
    probe: (c) =>
      onSmb(c, async (_smb, wc): Promise<NetReachProbeResult> => {
        const result = await worker.call(wc, { op: 'probe' })
        return result.kind === 'refused' ? toRefusal(result) : { kind: 'reachable' }
      }),
  }
}
