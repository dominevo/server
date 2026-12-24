/**
 * What libav complained about while decoding, counted instead of printed
 * (D1245).
 *
 * The worker keeps libav at FATAL, because a damaged HEVC stream writes several
 * ERROR lines per picture. That also hid every sign that a stream reaches the
 * decoder with pictures missing: the binding swallows a corrupt frame and hands
 * out the next one. The log callback has its own level, so the lines can be
 * counted while none is written.
 */

export type DecodeErrorKind =
  /** A picture refers to one the decoder never got: something was dropped before it. */
  | 'missingRef'
  /** A picture or its headers did not parse, or arrived in part. */
  | 'corrupt'
  /** The GPU, its driver, or a surface. */
  | 'hardware'
  | 'other'

export type DecodeErrorTotals = Readonly<Record<DecodeErrorKind, number>>

const NONE: DecodeErrorTotals = { missingRef: 0, corrupt: 0, hardware: 0, other: 0 }

const HARDWARE =
  /vaapi|\bva[A-Z]\w+|hwaccel|hwdownload|hwupload|hwframe|hardware|surface|qsv|cuvid|cuda|nvdec|videotoolbox|d3d11|dxva|failed to (?:sync|begin|render|end|issue|upload|create (?:decode|parameter))/i
const MISSING_REF =
  /could not find ref|missing reference|reference picture missing|frame RPS|co located POCs|reference (?:frames?|count)|unref short|short term buffer/i
const CORRUPT =
  /first slice in a frame|missing picture|no frame!|error while decoding|conceal|invalid|corrupt|non-existing|out of range|decode_slice|slice header|truncat|overread|cabac|ue_golomb/i

/** Hardware first: a driver's line may also carry the word "reference" or "invalid". */
export function classifyDecodeError(message: string): DecodeErrorKind {
  if (HARDWARE.test(message)) return 'hardware'
  if (MISSING_REF.test(message)) return 'missingRef'
  return CORRUPT.test(message) ? 'corrupt' : 'other'
}

export class DecodeErrorCounter {
  private counts: DecodeErrorTotals = NONE

  /** Count one libav line, and say what it was. */
  note(message: string): DecodeErrorKind {
    const kind = classifyDecodeError(message)
    this.counts = { ...this.counts, [kind]: this.counts[kind] + 1 }
    return kind
  }

  /** Totals of this worker's life. */
  get totals(): DecodeErrorTotals {
    return this.counts
  }
}
