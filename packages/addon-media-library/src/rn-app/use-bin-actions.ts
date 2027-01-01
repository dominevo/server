/**
 * use-bin-actions — restore, deletion for good and the days the bin keeps. Each tells what happened
 * from the mutation itself, which outlives the page: leaving the bin loses no answer.
 */
import { useMutation } from '@tanstack/react-query'
import { useCapClient, useNotice } from '@dominevo/viewer-kit'
import { errorKey, formatBytes, stayedLines, type BinEntry } from './media-files.js'
import { parseBinEmpty, parseBinRestore } from './media-files-parse.js'
import { useRefresh } from './use-media-files.js'
import { MEDIA_CAP, useMediaLanguage } from './use-media.js'
import { useMediaT } from './use-media-t.js'

/** What the calls of an emptying came to, one call per entry that was on screen. */
export interface Emptied {
  readonly removed: number
  readonly removedBytes: number
  /** Files the disk would not delete. */
  readonly failed: number
  /** Files of entries that had already left the bin. */
  readonly gone: number
  /** Files of entries whose call was refused or not answered. */
  readonly unanswered: number
  readonly error: unknown
}

const NOTHING_YET: Emptied = {
  removed: 0,
  removedBytes: 0,
  failed: 0,
  gone: 0,
  unanswered: 0,
  error: null,
}

function useReport(): {
  readonly tell: (title: string, message?: string) => void
  readonly failed: (error: unknown) => void
} {
  const t = useMediaT()
  const notify = useNotice()
  const tell = (title: string, message?: string): void =>
    notify({
      title,
      ...(message === undefined || message === '' ? {} : { message }),
      dismissLabel: t('media.common.ok'),
    })
  return { tell, failed: (error) => tell(t('media.files.error.title'), t(errorKey(error))) }
}

export function useRestoreEntry() {
  const client = useCapClient()
  const refresh = useRefresh()
  const t = useMediaT()
  const report = useReport()
  return useMutation({
    mutationFn: async (entryId: string) =>
      parseBinRestore(await client.mutate(MEDIA_CAP, 'restoreBinEntry', { entryId })),
    onSuccess: (done) => {
      const lines = stayedLines(done.results, t)
      report.tell(
        lines.length === 0
          ? t('media.files.result.restored', { count: done.restored })
          : t('media.files.result.restoredPartial', {
              count: done.restored,
              total: done.results.length,
            }),
        lines.join('\n'),
      )
    },
    onError: report.failed,
    onSettled: refresh,
  })
}

/**
 * Deletes the entries that were SHOWN, one call each: what entered the bin since the person counted
 * it stays there.
 */
export function useEmptyBin() {
  const client = useCapClient()
  const refresh = useRefresh()
  const t = useMediaT()
  const locale = useMediaLanguage()
  const report = useReport()
  return useMutation({
    mutationFn: async (entries: readonly BinEntry[]): Promise<Emptied> => {
      let total = NOTHING_YET
      for (const entry of entries) {
        try {
          const done = parseBinEmpty(
            await client.mutate(MEDIA_CAP, 'emptyBin', { entryId: entry.id }),
          )
          total = {
            ...total,
            removed: total.removed + done.removed,
            removedBytes: total.removedBytes + done.removedBytes,
            failed: total.failed + done.failed,
          }
        } catch (error) {
          total =
            errorKey(error) === 'media.files.error.unknown-entry'
              ? { ...total, gone: total.gone + entry.files }
              : { ...total, unanswered: total.unanswered + entry.files, error }
        }
      }
      return total
    },
    onSuccess: (done) => {
      const nothingAnswered = done.removed + done.failed + done.gone === 0 && done.error !== null
      if (nothingAnswered) return report.failed(done.error)
      report.tell(
        t('media.files.bin.emptied', {
          count: done.removed,
          size: formatBytes(done.removedBytes, locale),
        }),
        [
          ...(done.failed > 0 ? [t('media.files.bin.failed', { count: done.failed })] : []),
          ...(done.gone > 0 ? [t('media.files.bin.gone', { count: done.gone })] : []),
          ...(done.unanswered > 0
            ? [t('media.files.bin.unanswered', { count: done.unanswered })]
            : []),
        ].join('\n'),
      )
    },
    onSettled: refresh,
  })
}

export function useSetKeepDays() {
  const client = useCapClient()
  const refresh = useRefresh()
  const report = useReport()
  return useMutation({
    mutationFn: async (days: number): Promise<void> => {
      await client.mutate(MEDIA_CAP, 'setBinKeepDays', { days })
    },
    onError: report.failed,
    onSettled: refresh,
  })
}
