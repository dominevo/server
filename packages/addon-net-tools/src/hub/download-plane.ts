/**
 * GET /download/<hostId>/<shareId>?path=<relative>: the file as an attachment, whole or the ONE range asked.
 *
 *   &view=1    the same bytes under their real type when that is an image, video, audio or PDF
 *   &check=1   204 when it WOULD download, else the refusal
 *
 * What the status says is what is sent: a node that cannot offer a part answers whole (`200`,
 * `accept-ranges: none`), and a body that ends short of its announced length cuts the connection.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DataPlaneHandler } from '@dominevo/types'
import { parseRangeHeader } from '../shared/byte-range.js'
import { fileStamp } from '../shared/file-stamp.js'
import { viewableTypeOf } from '../shared/media-type.js'
import { callerOf } from './caller.js'
import { type FileBody, openFileBody, transportOf } from './file-body.js'
import {
  type FilesDataPlaneDeps,
  answer,
  disposition,
  parseAddress,
  refuseNoCaller,
  remoteNodeOf,
  statusOf,
} from './file-http.js'
import type { FileReadOffer } from './files-provider.js'

const quoted = (stamp: string | null): Record<string, string> =>
  stamp === null ? {} : { etag: `"${stamp}"` }

/** The stamp an `If-Range` header names. A date is no stamp, so it matches nothing and the file is sent whole. */
function ifRangeStamp(req: IncomingMessage): string | null {
  const header = req.headers['if-range']
  return typeof header === 'string' ? header.trim().replace(/^"(.*)"$/, '$1') : null
}

function headersOf(
  offer: Extract<FileReadOffer, { kind: 'offered' }>,
  view: boolean,
): Record<string, string> {
  const { name, size, modifiedAt, part } = offer
  const shownAs = view ? viewableTypeOf(name) : null
  return {
    'content-type': shownAs ?? 'application/octet-stream',
    'content-length': String(lengthOf(offer)),
    'content-disposition': disposition(shownAs === null ? 'attachment' : 'inline', name),
    'accept-ranges': offer.ranges ? 'bytes' : 'none',
    ...(part === null ? {} : { 'content-range': `bytes ${part.start}-${part.end}/${size}` }),
    ...quoted(fileStamp(size, modifiedAt)),
    ...(modifiedAt === null ? {} : { 'last-modified': new Date(modifiedAt).toUTCString() }),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }
}

const lengthOf = ({ size, part }: Extract<FileReadOffer, { kind: 'offered' }>): number =>
  part === null ? size : part.end - part.start + 1

/** Send `body` as it comes, no faster than the browser takes it (D447). `finished` is called once. */
function pipeBody(
  body: FileBody,
  res: ServerResponse,
  declared: number,
  finished: (outcome: string, sent: number) => void,
): void {
  const { stream } = body
  let sent = 0
  let done = false
  const finish = (outcome: string): void => {
    if (done) return
    done = true
    finished(outcome, sent)
    body.close(outcome)
  }
  stream.on('data', (chunk: Buffer) => {
    sent += chunk.length
    if (res.write(chunk)) return
    stream.pause()
    res.once('drain', () => stream.resume())
  })
  const cut = (outcome: string): void => {
    if (done) return
    res.destroy()
    finish(outcome)
  }
  stream.once('end', () => {
    // Fewer bytes than announced is a cut file, never a complete answer.
    if (sent !== declared) return cut('short')
    res.end()
    finish('complete')
  })
  stream.on('error', () => cut('read-error'))
  body.onLost(cut)
  res.once('close', () => finish('peer-closed'))
  if (stream.destroyed) return cut('read-error')
  // A ticket's body arrives paused, and a `data` listener does not start a paused stream.
  stream.resume()
}

export function createDownloadHandler(deps: FilesDataPlaneDeps): DataPlaneHandler {
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'GET') return answer(res, 405, { reason: 'method-not-allowed' })
    const caller = callerOf(req)
    if (caller === null) return refuseNoCaller(deps, res)
    const a = parseAddress(req.url)
    if (a === null) return answer(res, 400, { reason: 'bad-request' })
    const { hostId, shareId, path, params } = a
    const owner = caller.userId
    const transport = transportOf(deps, await remoteNodeOf(deps, owner, hostId))
    if (typeof transport !== 'string')
      return answer(res, statusOf(transport.reason), { reason: transport.reason })
    // The page asks first, with a request it can read the refusal of, and only then lets
    // the browser fetch the file itself (a navigation cannot show a JSON refusal). A check
    // authorizes and looks, and mints NO offer: offers are capped per process, and a
    // caller who may only browse must not be able to use them up.
    if (params.get('check') === '1') {
      const checked = await deps.files.checkFile({ owner, hostId, shareId, path })
      if (checked.kind !== 'file')
        return answer(res, statusOf(checked.reason), { reason: checked.reason })
      res.writeHead(204, { 'cache-control': 'no-store' })
      res.end()
      return
    }
    const range = parseRangeHeader(req.headers.range)
    const opened = await openFileBody(deps, transport, {
      owner,
      hostId,
      shareId,
      path,
      range,
      onlyIfStamp: range === null ? null : ifRangeStamp(req),
    })
    if (opened.kind === 'refused')
      return answer(res, statusOf(opened.reason), { reason: opened.reason, detail: opened.detail })
    if (opened.kind === 'unsatisfiable') {
      res.writeHead(416, {
        'content-range': `bytes */${opened.size}`,
        'content-length': '0',
        'accept-ranges': 'bytes',
        ...quoted(fileStamp(opened.size, opened.modifiedAt)),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      res.end()
      return
    }
    const { offer, body } = opened
    const declared = lengthOf(offer)
    const finished = (outcome: string, sent: number): void =>
      deps.logger.info('net-files: download finished', {
        tags: { hostId, nodeId: offer.reachNodeId },
        meta: {
          outcome,
          sentBytes: sent,
          declaredBytes: declared,
          startByte: offer.part?.start ?? 0,
        },
      })
    // The browser can leave while the file is being opened, before anything listens for it.
    if (res.destroyed) {
      body.close('browser gone before the download started')
      return finished('peer-closed', 0)
    }
    res.writeHead(offer.part === null ? 200 : 206, headersOf(offer, params.get('view') === '1'))
    pipeBody(body, res, declared, finished)
  }
}
