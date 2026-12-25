/**
 * The node side of a text saved by the editor. The bytes arrive as a peer-bytes ticket or a node stream and
 * are held whole (they are bounded by the edit limit) and compared with the length and hash the hub announced;
 * only then is the machine reached, so a body that is cut writes nothing. What was saved, or why not, is ONE
 * answer.
 */
import {
  type AddonNodeStreams,
  type AddonPeerBytes,
  type IScopedLogger,
  NET_EDIT_MAX_BYTES,
  type NetReachSaveResult,
  type NetReachStreamOfferResult,
  type NetSaveContent,
  type NetSaveGuard,
  type PeerBytesTicket,
} from '@dominevo/types'
import { sha256Of } from '../shared/editable-text.js'
import { collectBody } from './collect-body.js'
import { leftoverMarkOf } from './save-part.js'
import type { createTextSaver } from './save-text.js'
import { refusalLogMeta, type ShareBackend, type ShareConnection } from './share-backend.js'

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
  /** What the hub sent; anything else that arrives is a cut text. */
  readonly content: NetSaveContent
}

const failed = (detail: string) => ({ kind: 'refused', reason: 'failed', detail }) as const

/** Why what arrived is not written, or `null`: it is the whole text the hub announced. */
function notWhole(
  { content: declared }: SaveInput,
  arrived: Buffer | null,
): NetReachSaveResult | null {
  if (arrived === null)
    return {
      kind: 'refused',
      reason: 'too-large',
      detail: `the text is over ${NET_EDIT_MAX_BYTES} bytes`,
    }
  return arrived.length === declared.bytes && sha256Of(arrived) === declared.sha256
    ? null
    : failed('the text did not arrive whole; nothing was written')
}

/** Save what arrived and log how it went: sizes and reasons, never a word of the text. */
async function saveBody(
  deps: SaveOfferDeps,
  input: SaveInput,
  arrived: () => Promise<Buffer | null>,
): Promise<NetReachSaveResult> {
  const tags = { hostId: input.hostId, nodeId: deps.nodeId }
  const { conn, path, guard } = input
  let content: Buffer | null = null
  let broke: string | null = null
  let result: NetReachSaveResult
  try {
    content = await arrived()
  } catch (err) {
    broke = err instanceof Error ? err.message : String(err)
  }
  const refusal =
    broke === null
      ? notWhole(input, content)
      : failed(`the text did not arrive whole (${broke}); nothing was written`)
  if (refusal !== null || content === null)
    result = refusal ?? failed('no text arrived; nothing was written')
  else
    try {
      result = await deps.save(deps.backend, {
        conn,
        path,
        content,
        guard,
        onLeftover: (left) =>
          deps.logger.warn('net-reach: a save left a temporary copy behind', {
            tags,
            meta: { leftover: leftoverMarkOf(left) },
          }),
      })
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      result = { kind: 'refused', reason: 'outcome-unknown', detail }
    }
  const meta = {
    mode: guard.mode,
    bytes: content?.length ?? null,
    announcedBytes: input.content.bytes,
  }
  if (result.kind === 'refused')
    deps.logger.warn('net-reach: text save refused', {
      tags,
      meta: { ...meta, ...refusalLogMeta(result) },
    })
  else {
    deps.logger.info('net-reach: text save', { tags, meta: { ...meta, outcome: result.kind } })
    if (result.kind === 'saved' && result.lostAccess !== undefined)
      deps.logger.warn('net-reach: a save took a file away from someone who could read it', {
        tags,
        meta: { lostAccess: result.lostAccess },
      })
  }
  return result
}

export async function saveFromTicket(
  deps: SaveOfferDeps,
  input: SaveInput,
  ticket: PeerBytesTicket,
): Promise<NetReachSaveResult> {
  if (deps.peerBytes === undefined) return failed('this node has no peer-bytes transport')
  const opened = await deps.peerBytes.open(ticket)
  if (opened.kind !== 'body') {
    deps.logger.warn('net-reach: a save could not open its text', {
      tags: { hostId: input.hostId, nodeId: deps.nodeId },
      meta: { code: opened.code },
    })
    return failed(`source refused: ${opened.code}`)
  }
  return saveBody(deps, input, () => collectBody(opened.body.stream, NET_EDIT_MAX_BYTES))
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
      const result = await saveBody(deps, input, () => collectBody(wire, NET_EDIT_MAX_BYTES))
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
