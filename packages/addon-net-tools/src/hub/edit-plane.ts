/**
 * The editor's byte path:
 *
 *   GET /edit/<hostId>/<shareId>?path=<relative>                        → the text, with the hash of its bytes
 *   PUT …/edit/…?path=<relative>&mode=replace&expect=<sha256>           → writes only over that content
 *   PUT …/edit/…?path=<relative>&mode=copy | &mode=create               → writes a new file
 *
 * A text is bounded by the edit limit, so it is held whole here: a body that breaks off reaches no machine.
 * Its length and hash go ahead of it, so one that is cut between here and the node is not written either.
 * Nothing overwrites content the person was not told about; a mismatch answers `changed` (409).
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { posix } from 'node:path'
import {
  type CapCaller,
  type DataPlaneHandler,
  NET_EDIT_MAX_BYTES,
  type NetReachSaveResult,
  NetReachSaveResultSchema,
  type NetSaveContent,
  type NetSaveGuard,
  NetSaveGuardSchema,
} from '@dominevo/types'
import { resolveSharePath } from '../hosts/share-path.js'
import { collectBody } from '../reach/collect-body.js'
import { contentRefusal } from '../reach/save-text.js'
import { editableTextOf, sha256Of } from '../shared/editable-text.js'
import { callerOf } from './caller.js'
import {
  type FileBodyRefusal as Refused,
  openFileBody,
  refusalOf,
  transportOf,
} from './file-body.js'
import {
  type FileAddress,
  type FilesDataPlaneDeps,
  answer,
  parseAddress,
  refuseNoCaller,
  remoteNodeOf,
  statusOf,
} from './file-http.js'
import type { NetFilesSaveResult } from './files-provider.js'

/** A node's one-line answer to a save is far below this; more is not an answer. */
const MAX_ANSWER_BYTES = 64 * 1024

type Saved = Exclude<NetReachSaveResult, { kind: 'refused' }>

const refused = (reason: string, detail: string): Refused => refusalOf({ reason, detail })
const refuse = (res: ServerResponse, { reason, detail }: Refused): void =>
  answer(res, statusOf(reason), { kind: 'refused', reason, detail })

const tooLarge = (): Refused => refused('too-large', `the file is over ${NET_EDIT_MAX_BYTES} bytes`)

type Transport = 'ticket' | 'node-stream'

async function readText(
  deps: FilesDataPlaneDeps,
  transport: Transport,
  caller: CapCaller,
  { hostId, shareId, path }: FileAddress,
  res: ServerResponse,
): Promise<void> {
  const info = await deps.files.info({ caller, hostId, shareId, path, checkWrite: true })
  if (info.kind === 'refused') return refuse(res, refusalOf(info))
  const opened = await openFileBody(deps, transport, {
    owner: caller.userId,
    hostId,
    shareId,
    path,
    range: null,
    onlyIfStamp: null,
  })
  if (opened.kind === 'refused') return refuse(res, opened)
  if (opened.kind === 'unsatisfiable')
    return refuse(res, refused('failed', 'the node offered no bytes'))
  const { offer, body } = opened
  if (offer.size > NET_EDIT_MAX_BYTES) {
    body.close('too large to edit')
    return refuse(res, tooLarge())
  }
  let bytes: Buffer | null
  try {
    bytes = await collectBody(body.stream, NET_EDIT_MAX_BYTES)
  } catch {
    bytes = null
  } finally {
    body.close('read')
  }
  if (bytes === null || bytes.length !== offer.size) {
    deps.logger.warn('net-files: a text to edit broke off', {
      tags: { hostId, nodeId: offer.reachNodeId },
      meta: { receivedBytes: bytes?.length ?? null, declaredBytes: offer.size },
    })
    return refuse(res, refused('failed', 'the file could not be read to its end'))
  }
  const text = editableTextOf(bytes)
  if (text === null) return refuse(res, refused('not-text', 'the file is not UTF-8 text'))
  answer(res, 200, {
    kind: 'text',
    name: offer.name,
    text,
    sha256: sha256Of(bytes),
    size: bytes.length,
    modifiedAt: offer.modifiedAt,
    write: info.write,
  })
}

const plain = (result: NetFilesSaveResult): Saved | Refused =>
  result.kind === 'refused' ? refusalOf(result) : result

const unknownOutcome = (detail: string): Refused =>
  refused('outcome-unknown', `${detail}: look at the file before you save again`)

/** The node's one JSON line. Anything else means it is not known whether the text was written. */
function parseSaveAnswer(text: string): Saved | Refused {
  try {
    const parsed = NetReachSaveResultSchema.safeParse(JSON.parse(text))
    if (parsed.success) return plain(parsed.data)
  } catch {
    // Falls through: not JSON.
  }
  return unknownOutcome('the node did not say whether the text was saved')
}

interface SaveInput {
  readonly owner: string
  readonly hostId: string
  readonly shareId: string
  readonly path: string
  readonly guard: NetSaveGuard
}

const announced = (content: Buffer): NetSaveContent => ({
  bytes: content.length,
  sha256: sha256Of(content),
})

async function saveByTicket(
  deps: FilesDataPlaneDeps,
  input: SaveInput,
  content: Buffer,
): Promise<Saved | Refused> {
  if (deps.peerBytes === undefined)
    return refused('no-byte-transport', 'this hub has no peer-bytes transport')
  const offer = await deps.peerBytes.offer({
    label: 'net-tools save',
    declaredBytes: content.length,
    handler: (_req, out) => {
      out.writeHead(200, { 'content-type': 'application/octet-stream' })
      out.write(content)
      out.end()
    },
  })
  if (offer.kind !== 'ticket') return refused('failed', offer.code)
  const result = await deps.files.saveFromTicket({
    ...input,
    content: announced(content),
    ticket: offer.ticket,
  })
  // The node may have been lost while it was writing.
  if (result.kind === 'refused' && result.reason === 'node-unreachable')
    return unknownOutcome(`the node was lost (${result.detail})`)
  return plain(result)
}

async function saveByStream(
  deps: FilesDataPlaneDeps,
  input: SaveInput,
  content: Buffer,
): Promise<Saved | Refused> {
  if (deps.nodeStreams === undefined)
    return refused('no-node-streams', 'this hub has no node-streams facility')
  const offer = await deps.files.offerSaveStream({ ...input, content: announced(content) })
  if (offer.kind !== 'offer') return refusalOf(offer)
  const opened = await deps.nodeStreams.open(offer.offer)
  if (opened.kind !== 'session') return refused(opened.code, opened.detail)
  const wire = opened.session.stream
  wire.on('error', () => undefined)
  const answered = collectBody(wire, MAX_ANSWER_BYTES).catch(() => null)
  // Half-close: the node saves only once it has seen the end of the text.
  wire.end(content)
  const line = await answered
  opened.session.end('closed-local')
  return parseSaveAnswer(line?.toString('utf8') ?? '')
}

/** Where the text went, relative to the share's start folder as every path of the client is. */
const savedPath = (path: string, name: string): string =>
  posix.join(posix.dirname(resolveSharePath('/', path)), name).slice(1)

async function saveText(
  deps: FilesDataPlaneDeps,
  transport: Transport,
  caller: CapCaller,
  { hostId, shareId, path, params }: FileAddress,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const guard = NetSaveGuardSchema.safeParse({
    mode: params.get('mode'),
    expectSha256: params.get('expect') ?? undefined,
  })
  if (!guard.success) {
    req.resume()
    return refuse(res, refused('bad-request', 'mode must be replace (with expect), copy or create'))
  }
  let content: Buffer | null
  try {
    content = await collectBody(req, NET_EDIT_MAX_BYTES)
  } catch {
    deps.logger.warn('net-files: the text of a save broke off, nothing was written', {
      tags: { hostId },
    })
    return refuse(res, refused('failed', 'the text did not arrive whole; nothing was written'))
  }
  if (content === null) return refuse(res, tooLarge())
  const unwritable = contentRefusal(content)
  if (unwritable !== null) return refuse(res, unwritable)
  const input: SaveInput = { owner: caller.userId, hostId, shareId, path, guard: guard.data }
  const result =
    transport === 'ticket'
      ? await saveByTicket(deps, input, content)
      : await saveByStream(deps, input, content)
  const { mode } = guard.data
  if (result.kind === 'refused') {
    deps.logger.warn('net-files: text save refused', {
      tags: { hostId },
      meta: { mode, bytes: content.length, reason: result.reason },
    })
    return refuse(res, result)
  }
  deps.logger.info('net-files: text save finished', {
    tags: { hostId },
    meta: { mode, bytes: content.length, outcome: result.kind },
  })
  if (result.kind === 'changed') return answer(res, 409, result)
  answer(res, 200, { ...result, path: savedPath(path, result.name) })
}

export function createEditHandler(deps: FilesDataPlaneDeps): DataPlaneHandler {
  return async (req: IncomingMessage, res: ServerResponse) => {
    // Set before any await: an abort meanwhile must not surface as an unhandled error.
    req.on('error', () => undefined)
    if (req.method !== 'GET' && req.method !== 'PUT')
      return answer(res, 405, { reason: 'method-not-allowed' })
    const caller = callerOf(req)
    if (caller === null) return refuseNoCaller(deps, res)
    const a = parseAddress(req.url)
    if (a === null) {
      req.resume()
      return refuse(res, refused('bad-request', 'no such address'))
    }
    const transport = transportOf(deps, await remoteNodeOf(deps, caller.userId, a.hostId))
    if (typeof transport !== 'string') {
      req.resume()
      return refuse(res, transport)
    }
    return req.method === 'GET'
      ? readText(deps, transport, caller, a, res)
      : saveText(deps, transport, caller, a, req, res)
  }
}
