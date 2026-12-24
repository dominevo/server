/**
 * media-continuity — which device a position was left on, and what a title's page says about it.
 *
 * The hub stores, with each position, the device that wrote it: an id this device minted for
 * itself (kept on the device, never a token) and the name the hub knows the device by, when the
 * shell has one. A position left on ANOTHER device is offered as "Paused on <device> at 41:07 ·
 * Continue here"; one left on this device is simply the resume button.
 */
import type { MediaContinueEntry, MediaProgress, MediaProgressDevice } from '@dominevo/types'

export const MEDIA_DEVICE_STORAGE_KEY = 'viewer-media-device-v1'
const DEVICE_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const DEVICE_ID_LENGTH = 22
const DEVICE_ID_SHAPE = /^[A-Za-z0-9_-]{8,64}$/
export const DEVICE_NAME_MAX = 64

/** A fresh device id. It names an installation, it is not a secret: `random` is `Math.random` in the app. */
export function mintDeviceId(random: () => number): string {
  let id = ''
  for (let i = 0; i < DEVICE_ID_LENGTH; i += 1) {
    id += DEVICE_ID_ALPHABET.charAt(Math.floor(random() * DEVICE_ID_ALPHABET.length))
  }
  return id
}

export function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_ID_SHAPE.test(value)
}

/** A name a person can read, or `null`: blank is no name, and a long one is cut to what the hub takes. */
export function readableDeviceName(raw: string | null | undefined): string | null {
  const name = (raw ?? '').trim().slice(0, DEVICE_NAME_MAX).trim()
  return name.length > 0 ? name : null
}

/** The device a write is signed with; `null` until this device's id is read (the write goes without). */
export function writeDevice(
  id: string | null,
  name: string | null | undefined,
): MediaProgressDevice | null {
  return id === null ? null : { id, name: readableDeviceName(name) }
}

function isWire(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** The device of a stored position; `null` for a hub or a write that names none. */
export function parseProgressDevice(raw: unknown): MediaProgressDevice | null {
  if (!isWire(raw) || !isDeviceId(raw.id)) return null
  return { id: raw.id, name: typeof raw.name === 'string' ? readableDeviceName(raw.name) : null }
}

export interface PausedElsewhere {
  /** The other device's name, or `null` when the hub knows none ("another device"). */
  readonly deviceName: string | null
  /** Where "Continue here" starts: the same second the page's resume button names. */
  readonly positionMs: number
  /** When it was left there. */
  readonly updatedAt: number
  /**
   * The other device is still reporting, by the hub's clock (`MediaProgress.recent`): "Playing on".
   * Otherwise "Paused on". A hub that does not say never claims a playback, and neither does an
   * answer too old to speak for now.
   */
  readonly playing: boolean
}

export interface PausedElsewhereInput {
  readonly progress: MediaProgress | null | undefined
  /** Where playing here would start (the page's own resume position); zero is nothing to continue. */
  readonly resumeMs: number
  /** This device's own id; `null` while it is not read yet, and then nothing is claimed. */
  readonly thisDeviceId: string | null
  /** The title runs on a TV right now: that banner speaks instead. */
  readonly onTv: boolean
  /**
   * The hub's answer is young enough to speak for now (`use-title-progress`). An old "playing" is
   * not repeated: the other device may have stopped since.
   */
  readonly fresh: boolean
}

/** The position left on another device, or `null`: nothing to resume, left here, or not known where. */
export function pausedElsewhere({
  progress,
  resumeMs,
  thisDeviceId,
  onTv,
  fresh,
}: PausedElsewhereInput): PausedElsewhere | null {
  if (onTv || thisDeviceId === null) return null
  if (progress === null || progress === undefined) return null
  if (progress.watched || resumeMs <= 0) return null
  const device = progress.device ?? null
  if (device === null || device.id === thisDeviceId) return null
  return {
    deviceName: device.name,
    positionMs: resumeMs,
    updatedAt: progress.updatedAt,
    playing: fresh && progress.recent === true,
  }
}

export interface PausedWhen {
  readonly key: 'media.paused.today' | 'media.paused.yesterday' | 'media.paused.onDate'
  readonly values: { readonly time: string; readonly date: string }
}

const DAY_MS = 86_400_000

function startOfDay(at: number): number {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** "today at 22:14", "yesterday at 22:14" or "12 March": when the position was left. */
export function pausedWhen(updatedAt: number, now: number, locale: string): PausedWhen {
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
    updatedAt,
  )
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).format(updatedAt)
  const today = startOfDay(now)
  const key =
    updatedAt >= today
      ? 'media.paused.today'
      : updatedAt >= today - DAY_MS
        ? 'media.paused.yesterday'
        : 'media.paused.onDate'
  return { key, values: { time, date } }
}

/** The part of a title that decides which "Continue watching" entries a removal takes away. */
export interface ContinueRef {
  readonly id: string
  readonly seriesId: string | null
}

/**
 * The row without what the person removed: the title itself, and for an episode every entry of
 * its series (the hub removes a series whole). Nothing else moves.
 */
export function withoutContinue(
  entries: readonly MediaContinueEntry[],
  removed: ContinueRef,
): readonly MediaContinueEntry[] {
  return entries.filter(
    ({ item }) =>
      item.id !== removed.id &&
      (removed.seriesId === null ||
        (item.seriesId !== removed.seriesId && item.id !== removed.seriesId)),
  )
}

/** Whether the hub said it removed the title; anything else (no answer included) is a failure. */
export function isDismissAnswer(raw: unknown): boolean {
  return isWire(raw) && raw.dismissed === true
}
