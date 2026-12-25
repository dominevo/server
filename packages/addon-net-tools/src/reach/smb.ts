import { posix } from 'node:path'
import type {
  NetReachDoneResult,
  NetReachListResult,
  NetReachProbeResult,
  NetReachRefusal,
  NetReachSaveResult,
} from '@dominevo/types'
import {
  NET_EDIT_MAX_BYTES,
  NetFileEntrySchema,
  NetFileWritableSchema,
  NetSaveChangedSchema,
  NetSha256Schema,
} from '@dominevo/types'
import { z } from 'zod'
import { sha256Of } from '../shared/editable-text.js'
import { savePartPathOf } from './save-part.js'
import { alsoLeft, outcomeUnknown } from './save-progress.js'
import {
  connectionMismatch,
  type ShareBackend,
  type ShareConnection,
  type ShareFileStat,
  type ShareReadOpen,
  type ShareWriteOpen,
  type SmbConnection,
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
  detail: detailOf(refusal),
})

const detailOf = ({ detail, status }: WorkerRefusal): string =>
  status === undefined || detail.includes(status) ? detail : `${detail} [${status}]`

/** The server states for which a rename-over is retried as the aside dance. */
const REPLACE_FALLBACK_STATUSES: ReadonlySet<string> = new Set([
  'ACCESS_DENIED',
  'SHARING_VIOLATION',
])

const ListAnswerSchema = z.object({ entries: z.array(NetFileEntrySchema) })
const StatAnswerSchema = z.object({
  name: z.string(),
  size: z.number().int().nonnegative(),
  modifiedAt: z.number().int().nonnegative().nullable(),
  writable: NetFileWritableSchema,
})
const SaveAnswerSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('saved'),
    sha256: NetSha256Schema,
    size: z.number().int().nonnegative(),
    modifiedAt: z.number().int().nonnegative().nullable(),
    created: z.boolean(),
    /** The temporary copy, when it could not be removed. */
    leftover: z.string().nullable(),
  }),
  NetSaveChangedSchema.pick({ current: true }).extend({ outcome: z.literal('changed') }),
])
/**
 * A save that was refused, or whose worker died: the stage it had reached decides whether the file is as it
 * was. The worker names the copy itself when it still can.
 */
function refusedSave(refusal: WorkerRefusal, part: string): NetReachSaveResult {
  const named = refusal.detail.includes(part)
  if (refusal.stage === 'staged') {
    const why = detailOf(refusal)
    return outcomeUnknown(
      named ? why : `${why}; the file may be cut, and the whole new text may be at ${part}`,
    )
  }
  return alsoLeft(toRefusal(refusal), refusal.stage === 'staging' && !named ? part : null)
}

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

  const stat: ShareBackend['stat'] = (c, path, check) =>
    onSmb(c, async (_smb, wc): Promise<ShareFileStat> => {
      const result = await worker.call(wc, {
        op: 'stat',
        path,
        checkRead: check?.read === true,
        checkWrite: check?.write === true,
      })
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
        modifiedAt: parsed.data.modifiedAt,
        writable: parsed.data.writable,
      }
    })

  /**
   * One worker does the whole save. It writes INSIDE the existing file, held so that nobody else can open
   * it: that keeps the owner, the access list and a link the server resolves by itself, none of which a
   * rename over the file would. A NEW file takes the access list of its folder, also when it is the copy of a
   * more private one (`likePath` is not used): the client can not set one.
   */
  const saveText: ShareBackend['saveText'] = (c, path, request) =>
    onSmb(c, async (_smb, wc): Promise<NetReachSaveResult> => {
      const { content, guard, onLeftover } = request
      const name = posix.basename(path)
      const part = savePartPathOf(path)
      const result = await worker.call(
        wc,
        {
          op: 'save',
          path,
          part,
          bytes: content.length,
          expectSha256: guard.mode === 'replace' ? guard.expectSha256 : null,
          maxBytes: NET_EDIT_MAX_BYTES,
        },
        content,
      )
      if (result.kind === 'refused') {
        if (result.stage !== 'written' && result.stage !== 'placed')
          return refusedSave(result, part)
        // The text was whole in its place before the worker was lost; only the look at its time is missing.
        const left = result.stage === 'written' ? part : null
        if (left !== null) onLeftover(left)
        return {
          kind: 'saved',
          name,
          sha256: sha256Of(content),
          size: content.length,
          modifiedAt: null,
          ownerKept: guard.mode === 'replace' ? true : null,
          leftover: left,
        }
      }
      const parsed = SaveAnswerSchema.safeParse(result.body)
      if (!parsed.success) return outcomeUnknown('the SMB worker answered an unknown shape')
      const answer = parsed.data
      if (answer.outcome === 'changed') return { kind: 'changed', current: answer.current }
      if (answer.leftover !== null) onLeftover(answer.leftover)
      return {
        kind: 'saved',
        name,
        sha256: answer.sha256,
        size: answer.size,
        modifiedAt: answer.modifiedAt,
        ownerKept: answer.created ? null : true,
        leftover: answer.leftover,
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
        lostAccess: null,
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
    saveText,
    openRead: (c, path, span) =>
      onSmb(c, async (_smb, wc): Promise<ShareReadOpen> => {
        const open = await worker.openRead(wc, path, span)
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
