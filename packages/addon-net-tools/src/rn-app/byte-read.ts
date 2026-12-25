/**
 * byte-read — a part of a file from the download plane. The status is always read: a node that cannot send parts
 * answers with the whole file, which is taken only when it is small enough and cut off otherwise.
 */
import { bodyText, callPlane, type AnswerHead, type ByteHttpDeps } from './byte-http.js'
import { READ_TIMEOUT_MS, TEXT_CHUNK_BYTES } from './file-limits.js'
import { NetBytesError, planePath, reasonOfBody, type ShareFileAddress } from './net-transfer.js'
import type { RangeBytes } from './text-window.js'

/** Which bytes: the last `last`, from `from` on, or `from` to `to` (included). */
export type ByteRange =
  | { readonly last: number }
  | { readonly from: number }
  | { readonly from: number; readonly to: number }

export function rangeHeader(range: ByteRange): string {
  if ('last' in range) return `bytes=-${String(range.last)}`
  return `bytes=${String(range.from)}-${'to' in range ? String(range.to) : ''}`
}

interface ContentRange {
  /** `null`: the range was past the end. */
  readonly part: { readonly from: number; readonly to: number } | null
  readonly size: number
}

export function parseContentRange(value: string | null): ContentRange | null {
  const found = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(value?.trim() ?? '')
  if (found === null) return null
  const [, from, to, size] = found
  return {
    part: from === undefined || to === undefined ? null : { from: Number(from), to: Number(to) },
    size: Number(size),
  }
}

function lengthOf(head: AnswerHead): number | null {
  const told = head.header('content-length')
  return told !== null && /^\d+$/.test(told) ? Number(told) : null
}

const PARTIAL = 206
const OK = 200
const PAST_END = 416

/** One read. Rejects with the plane's refusal, or with `network` when the link broke or the answer is cut. */
export async function readRange(
  deps: ByteHttpDeps,
  address: ShareFileAddress,
  range: ByteRange,
  signal?: AbortSignal,
  timeoutMs: number = READ_TIMEOUT_MS,
): Promise<RangeBytes> {
  const answer = await callPlane(deps, {
    method: 'GET',
    path: planePath('download', address),
    headers: { Range: rangeHeader(range) },
    timeoutMs,
    ...(signal === undefined ? {} : { signal }),
    // A whole file of unknown length may be anything: not wanted either.
    unwanted: (head) =>
      head.status === OK && (lengthOf(head) ?? Number.POSITIVE_INFINITY) > TEXT_CHUNK_BYTES,
  })
  if (answer.stopped) return { kind: 'unwanted', size: lengthOf(answer) }
  const told = parseContentRange(answer.header('content-range'))
  if (answer.status === PAST_END && told !== null) return { kind: 'past-end', size: told.size }
  if (answer.status === OK)
    return { kind: 'whole', bytes: answer.body, size: answer.body.byteLength }
  if (answer.status !== PARTIAL)
    throw new NetBytesError(reasonOfBody(answer.status, bodyText(answer)), answer.status)
  if (told === null || told.part === null) throw new NetBytesError('failed', answer.status)
  if (told.part.to - told.part.from + 1 !== answer.body.byteLength)
    throw new NetBytesError('network', answer.status)
  return { kind: 'part', bytes: answer.body, from: told.part.from, size: told.size }
}
