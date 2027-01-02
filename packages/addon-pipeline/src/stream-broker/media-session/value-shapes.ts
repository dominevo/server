import {
  type AudioLevelValue,
  type BoxesValue,
  type MotionValue,
  type ObjectDetection,
  STREAM_VALUES_MAX_ITEMS,
  type StreamBox,
  type StreamRect,
  type StreamValues,
} from '@dominevo/types'
import {
  BOXES_HOLD_MS,
  MOTION_HOLD_MS,
  SOUND_LEVEL_FLOOR_DBFS,
  VALUES_SEND_MAX_BYTES,
} from './limits.js'
import type { MotionOfCamera, SoundWindow, TrackedFrame } from './value-feed.js'

const ID_MAX = 128
const WORD_MAX = 64
const LABEL_MAX = 256

/** A picture whose size is not known has no parts to say a rectangle in. */
export class UnreadableValue extends Error {}

const part = (value: number): number =>
  Number.isFinite(value) ? Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000 : 0

/** A rectangle in pixels of a picture, as parts of it. What lies outside the picture is cut off. */
function rectOf(
  { x, y, width, height }: PixelRect,
  frameWidth: number,
  frameHeight: number,
): StreamRect {
  if (!(frameWidth > 0) || !(frameHeight > 0)) {
    throw new UnreadableValue(`a picture of ${frameWidth} by ${frameHeight}`)
  }
  const [left, right] = [part(x / frameWidth), part((x + width) / frameWidth)]
  const [top, bottom] = [part(y / frameHeight), part((y + height) / frameHeight)]
  return [left, top, part(right - left), part(bottom - top)]
}

interface PixelRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

const wordOf = (word: string, fallback: string): string =>
  word.length > 0 ? word.slice(0, WORD_MAX) : fallback

/** What a box is of, and the name on it when it has one. */
function namedOf(detection: ObjectDetection): Pick<StreamBox, 'kind' | 'label'> {
  const { macroClass, labels } = detection
  if (macroClass !== 'face' && macroClass !== 'plate') return { kind: 'object', label: null }
  const [best] = [...labels].sort((one, other) => other.score - one.score)
  return { kind: macroClass, label: best === undefined ? null : best.label.slice(0, LABEL_MAX) }
}

/** The boxes of one tracked frame, highest score first. An empty list: nothing is there. */
export function boxesOf({ detections, frameWidth, frameHeight }: TrackedFrame): BoxesValue {
  const items = detections
    .map((detection, index): StreamBox => {
      const id = detection.track?.trackId ?? detection.id
      return {
        id: id.length > 0 ? id.slice(0, ID_MAX) : `#${index}`,
        ...namedOf(detection),
        cls: wordOf(detection.macroClass, 'object'),
        score: Math.round(part(detection.score) * 1_000) / 1_000,
        box: rectOf(detection.bbox, frameWidth, frameHeight),
      }
    })
    .sort((one, other) => other.score - one.score)
  return {
    holdMs: BOXES_HOLD_MS,
    items: items.slice(0, STREAM_VALUES_MAX_ITEMS),
    more: Math.max(0, items.length - STREAM_VALUES_MAX_ITEMS),
  }
}

/** What the analysis said of one picture: the regions that passed, largest first. */
export function motionOf({ motion }: MotionOfCamera): MotionValue {
  const { frameWidth, frameHeight } = motion
  const passed = [...motion.regions]
    .sort((one, other) => other.bbox.w * other.bbox.h - one.bbox.w * one.bbox.h)
    .map(({ bbox: { x, y, w, h } }) =>
      rectOf({ x, y, width: w, height: h }, frameWidth, frameHeight),
    )
  return {
    holdMs: MOTION_HOLD_MS,
    on: motion.detected === true,
    passed: passed.slice(0, STREAM_VALUES_MAX_ITEMS),
    more: Math.max(0, passed.length - STREAM_VALUES_MAX_ITEMS),
  }
}

/**
 * The level of one window of sound. A live level is known only after its window, so the range is
 * moved forward: it begins at `fromMs`, the newest picture of the stream, and lasts one window.
 *
 * @returns `null`: the window says no level, which is no news.
 */
export function audioLevelOf({ frame }: SoundWindow, fromMs: number): AudioLevelValue | null {
  const dbfs = frame.level?.dbfs
  if (dbfs === undefined || Number.isNaN(dbfs)) return null
  const lastsMs = Math.round(frame.endMs - frame.startMs)
  return {
    fromMs,
    toMs: fromMs + (lastsMs > 0 ? lastsMs : 0),
    dbfs: Math.round(Math.min(0, Math.max(SOUND_LEVEL_FLOOR_DBFS, dbfs)) * 10) / 10,
    heard: frame.detections.length > 0,
  }
}

const encoder = new TextEncoder()

/** One item less of the longer list: the last one, which has the lowest score or is the smallest. */
function oneLess(values: StreamValues): StreamValues | null {
  const { boxes, motion } = values
  const boxCount = boxes?.items.length ?? 0
  const regionCount = motion?.passed.length ?? 0
  if (boxes != null && boxCount > 0 && boxCount >= regionCount) {
    return { ...values, boxes: { ...boxes, items: boxes.items.slice(0, -1), more: boxes.more + 1 } }
  }
  if (motion != null && regionCount > 0) {
    const passed = motion.passed.slice(0, -1)
    return { ...values, motion: { ...motion, passed, more: motion.more + 1 } }
  }
  return null
}

/**
 * One message of values as UTF-8, {@link VALUES_SEND_MAX_BYTES} at most: what does not fit is left
 * out whole and counted in `more`.
 *
 * @returns `null`: it does not fit even without its lists.
 */
export function packValues(values: StreamValues): Uint8Array | null {
  let left: StreamValues | null = values
  while (left !== null) {
    const bytes = encoder.encode(JSON.stringify(left))
    if (bytes.byteLength <= VALUES_SEND_MAX_BYTES) return bytes
    left = oneLess(left)
  }
  return null
}
