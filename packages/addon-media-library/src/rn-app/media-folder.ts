/**
 * media-folder — the pure part of a title's folder and its move: what is polled, which step is on,
 * how long is left and whether the button of a preview may be there.
 */
import type { MediaMovePreview, MediaMoveStatus, MediaUseFolderPreview } from '@dominevo/types'
import type { Translate } from './i18n/index.js'

export const MOVE_POLL_MS = 2_000

/**
 * A move is asked about again only while somebody looks at the page, and it runs or the read that
 * would have said so failed.
 */
export function movePollMs(
  status: MediaMoveStatus | null | undefined,
  looking: boolean,
  failed = false,
): number | false {
  const unknown = failed && (status === null || status === undefined)
  return looking && (unknown || status?.state === 'running') ? MOVE_POLL_MS : false
}

export type MoveStep = NonNullable<MediaMoveStatus['step']>
/**
 * `atEnd`: the originals, which go only after every file is in place. `none`: nothing to do.
 * `waiting`: a last step left pending.
 */
export type MoveStepState = 'now' | 'waiting' | 'done' | 'later' | 'atEnd' | 'none'

const STEPS: readonly MoveStep[] = ['copy', 'check', 'remove']

export function moveSteps(
  status: Pick<MediaMoveStatus, 'step' | 'bytesTotal' | 'reason'>,
): readonly { readonly step: MoveStep; readonly state: MoveStepState }[] {
  const on = status.step === null ? -1 : STEPS.indexOf(status.step)
  return STEPS.map((step, index) => {
    if (step === 'copy' && status.bytesTotal === 0) return { step, state: 'none' }
    if (index === on) return { step, state: status.reason === null ? 'now' : 'waiting' }
    if (index < on) return { step, state: 'done' }
    return { step, state: step === 'remove' ? 'atEnd' : 'later' }
  })
}

/** How far it is, 0..1: by what is copied, else by the files. */
export function moveFraction(status: MediaMoveStatus): number {
  const [done, total] =
    status.bytesTotal > 0
      ? [status.bytesDone, status.bytesTotal]
      : [status.filesDone, status.filesTotal]
  return total <= 0 ? 0 : Math.min(1, done / total)
}

/** `null` when it cannot be told: nothing is said. */
export function timeLeft(seconds: number | null, t: Translate): string | null {
  if (seconds === null) return null
  if (seconds < 60) return t('media.files.running.underMinute')
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return t('media.files.running.minutes', { count: minutes })
  return t('media.files.running.hours', { count: Math.round(minutes / 60) })
}

/** `refused`: the reason stands where the button was. `confirm`: the disk has to be confirmed. */
export function startGate(
  preview: Pick<MediaMovePreview, 'refusal' | 'emptyLibrary'>,
  diskConfirmed: boolean,
): 'refused' | 'confirm' | 'ready' {
  if (preview.refusal !== null) return 'refused'
  return preview.emptyLibrary && !diskConfirmed ? 'confirm' : 'ready'
}

/** What the person read before pressing no longer holds for a move. */
export function movePreviewChanged(shown: MediaMovePreview, fresh: MediaMovePreview): boolean {
  const short = (p: MediaMovePreview): boolean => p.freeBytesAfter === null || p.freeBytesAfter < 0
  return (
    shown.refusal !== fresh.refusal ||
    shown.emptyLibrary !== fresh.emptyLibrary ||
    short(shown) !== short(fresh) ||
    shown.videos !== fresh.videos ||
    shown.otherFiles !== fresh.otherFiles
  )
}

/** The same for using a folder: what is found there, and what cannot be carried over. */
export function usePreviewChanged(
  shown: MediaUseFolderPreview,
  fresh: MediaUseFolderPreview,
): boolean {
  return (
    shown.refusal !== fresh.refusal ||
    shown.found !== fresh.found ||
    shown.total !== fresh.total ||
    shown.historyLost !== fresh.historyLost
  )
}

export function missingLabel(entry: MediaUseFolderPreview['missing'][number]): string {
  if (entry.episodeNumber === null) return entry.name
  const episode = `E${entry.episodeNumber}`
  return entry.seasonNumber === null ? episode : `S${entry.seasonNumber} ${episode}`
}
