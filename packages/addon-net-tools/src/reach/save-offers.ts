/**
 * The node side of a text saved by the editor. The bytes arrive as a peer-bytes ticket or a node stream and
 * are held whole (they are bounded by the edit limit); only then is the machine reached, so a body that
 * breaks off writes nothing. What was saved, or why not, is ONE answer.
 */
import {
  type AddonNodeStreams,
  type AddonPeerBytes,
  type IScopedLogger,
  NET_EDIT_MAX_BYTES,
  type NetReachSaveResult,
  type NetReachStreamOfferResult,
  type NetSaveGuard,
  type PeerBytesTicket,
} from '@dominevo/types'
import { collectBody } from './collect-body.js'
import type { createTextSaver } from './save-text.js'
import { type ShareBackend, type ShareConnection, refusalLogMeta } from './share-backend.js'

export const NET_FILES_SAVE_PURPOSE = 'net-files-save'

export interface SaveOfferDeps {
  readonly logger: IScopedLogger
  readonly nodeId: string
  readonly nodeStreams: AddonNodeStreams | undefined
  readonly peerBytes: AddonPeerBytes | undefined
  readonly backend: ShareBackend
  readonly save: ReturnType<typeof createTextSaver>
}

export interface SaveInput {
  readonly hostId: string
  readonly conn: ShareConnection
  readonly path: string
  readonly guard: NetSaveGuard
}

const failed = (detail: string) => ({ kind: 'refused', reason: 'failed', detail }) as const

/** Save a collected body and log how it went: sizes and reasons, never a word of the text. */
async function saveBody(
  deps: SaveOfferDeps,
  input: SaveInput,
  content: Buffer | null,
): Promise<NetReachSaveResult> {
  const tags = { hostId: input.hostId, nodeId: deps.nodeId }
  const { conn, path, guard } = input
  let result: NetReachSaveResult
  if (content === null)
    result = {
      kind: 'refused',
      reason: 'too-large',
      detail: `the text is over ${NET_EDIT_MAX_BYTES} bytes`,
    }
  else
    result = await deps.save(deps.backend, {
      conn,
      path,
      content,
      guard,
      onLeftover: (left) =>
        deps.logger.warn('net-reach: a save left a temporary copy behind', {
          tags,
          meta: { path: left },
        }),
    })
  const meta = { mode: guard.mode, bytes: content?.length ?? null }
  if (result.kind === 'refused')
    deps.logger.warn('net-reach: text save refused', {
      tags,
      meta: { ...meta, ...refusalLogMeta(result) },
    })
  else deps.logger.info('net-reach: text save', { tags, meta: { ...meta, outcome: result.kind } })
  return result
}

export async function saveFromTicket(
  deps: SaveOfferDeps,
  input: SaveInput,
  ticket: PeerBytesTicket,
): Promise<NetReachSaveResult> {
  if (deps.peerBytes === undefined) return failed('this node has no peer-bytes transport')
  const tags = { hostId: input.hostId, nodeId: deps.nodeId }
  const opened = await deps.peerBytes.open(ticket)
  if (opened.kind !== 'body') {
    deps.logger.warn('net-reach: a save could not open its text', {
      tags,
      meta: { code: opened.code },
    })
    return failed(`source refused: ${opened.code}`)
  }
  let content: Buffer | null
  try {
    content = await collectBody(opened.body.stream, NET_EDIT_MAX_BYTES)
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    deps.logger.warn('net-reach: the text of a save broke off, nothing was written', {
      tags,
      meta: { detail },
    })
    return failed('the text did not arrive whole; nothing was written')
  }
  return saveBody(deps, input, content)
}

export function offerSaveStream(deps: SaveOfferDeps, input: SaveInput): NetReachStreamOfferResult {
  if (deps.nodeStreams === undefined)
    return failed('this node has no node-streams facility; update it')
  const tags = { hostId: input.hostId, nodeId: deps.nodeId }
  const offered = deps.nodeStreams.offer({
    purpose: NET_FILES_SAVE_PURPOSE,
    label: 'net-tools save',
    handler: async (session) => {
      const wire = session.stream
      wire.on('error', () => undefined)
      let content: Buffer | null
      try {
        content = await collectBody(wire, NET_EDIT_MAX_BYTES)
      } catch {
        deps.logger.warn('net-reach: the text of a save broke off, nothing was written', { tags })
        session.end('error')
        return
      }
      let result: NetReachSaveResult
      try {
        result = await saveBody(deps, input, content)
      } catch (err) {
        result = failed(err instanceof Error ? err.message : String(err))
        deps.logger.error('net-reach: text save failed', { tags, meta: { detail: result.detail } })
      }
      if (wire.writable) wire.end(`${JSON.stringify(result)}\n`)
      else session.end('error')
    },
  })
  if (offered.kind !== 'offer') {
    deps.logger.warn('net-reach: text save offer refused', { tags, meta: { code: offered.code } })
    return failed(`offer refused: ${offered.code}`)
  }
  return {
    kind: 'offer',
    offer: offered.offer,
    name: input.path.split('/').pop() ?? input.path,
    size: null,
  }
}
