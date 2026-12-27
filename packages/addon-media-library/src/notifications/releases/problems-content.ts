/** What of the library needs a person: a source or a folder that cannot be read, a disk nearly full. */
import type { Locale } from '@dominevo/types'
import { addDays, dayOf, dayStartMs } from '../../calendar-day.js'
import type { LibraryDisk, LibraryHealth, LibraryProblem } from '../../library-health.js'
import { notifyCountText, notifyText } from '../texts.js'
import { freePercentOf } from './record-kinds.js'
import {
  nothing,
  type ReleaseContent,
  type ReleaseContentAsk,
  type ReleaseMessageContent,
} from './release-content.js'
import { cutTitle, moreLine, RELEASE_LINES_MAX, type ReleaseWords } from './release-lines.js'

/** A problem that stays is told again after this many days. */
const TELL_AGAIN_DAYS = 7
/** A source that does not answer once may be restarting: it is looked at again before anybody is told. */
const CONFIRM_MS = 5 * 60_000
const GIGA = 1_000_000_000

interface FullDisk extends LibraryDisk {
  readonly kind: 'disk'
}
type ToldProblem = LibraryProblem | FullDisk

function keyOf(problem: ToldProblem): string {
  return problem.kind === 'source' ? `source:${problem.source}` : `${problem.kind}:${problem.root}`
}

const freeOf = ({ freeBytes, totalBytes }: LibraryDisk): number => (freeBytes / totalBytes) * 100

function problemsIn({ problems, disks }: LibraryHealth, limit: number): readonly ToldProblem[] {
  const full = disks
    .filter((disk) => freeOf(disk) < limit)
    .map((disk): FullDisk => ({ ...disk, kind: 'disk' }))
  return [...problems, ...full]
}

function lineOf(locale: Locale, problem: ToldProblem): string {
  if (problem.kind === 'source') {
    return notifyText(locale, `release.problems.source.${problem.source}`)
  }
  const root = cutTitle(problem.root)
  if (problem.kind === 'folder') {
    return notifyText(locale, `release.problems.folder.${problem.why}`, { root })
  }
  const size = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'gigabyte',
    maximumFractionDigits: 0,
  }).format(problem.freeBytes / GIGA)
  const percent = Math.floor(freeOf(problem))
  return notifyText(locale, 'release.problems.disk', { root, percent, size })
}

function problemsWords(locale: Locale, problems: readonly ToldProblem[]): ReleaseWords {
  const shown = problems.slice(0, RELEASE_LINES_MAX).map((problem) => lineOf(locale, problem))
  return {
    title: notifyCountText(locale, 'release.problems.title', problems.length),
    body: [...shown, ...moreLine(locale, problems.length - shown.length)].join('\n'),
  }
}

export async function problemsContent({
  rule,
  nowMs,
  firstTriedMs,
  health,
}: ReleaseContentAsk): Promise<ReleaseContent> {
  const problems = problemsIn(await health(), freePercentOf(rule.config))
  if (problems.length === 0) return nothing('the library has no problem')
  const forgetBefore = dayStartMs(addDays(dayOf(firstTriedMs), 1 - TELL_AGAIN_DAYS))
  const byTarget = rule.config.targetIds.flatMap((targetId) => {
    const told = rule.problemsTold?.[targetId] ?? {}
    const news = problems.filter((problem) => (told[keyOf(problem)] ?? 0) < forgetBefore)
    return news.length === 0 ? [] : [{ targetId, news }]
  })
  if (byTarget.length === 0) return nothing('its problems were told in the last days')
  const unsure = byTarget.some(({ news }) => news.some(({ kind }) => kind !== 'disk'))
  if (unsure && nowMs - firstTriedMs < CONFIRM_MS) {
    const why = 'a source or a folder that cannot be read is looked at again'
    return { kind: 'unread', why, retryMs: CONFIRM_MS }
  }
  const messages = byTarget.map(
    ({ targetId, news }): ReleaseMessageContent => ({
      targetIds: [targetId],
      after: null,
      wordsIn: (locale) => problemsWords(locale, news),
      subjectIds: [],
      pictured: null,
      told: { kind: 'problems', note: { keys: news.map(keyOf), at: firstTriedMs, forgetBefore } },
    }),
  )
  return { kind: 'messages', messages, facts: { problems: problems.length } }
}
