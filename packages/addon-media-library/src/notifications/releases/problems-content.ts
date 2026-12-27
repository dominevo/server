/** What of the library needs a person: a source or a folder that cannot be read, a disk nearly full. */
import type { Locale } from '@dominevo/types'
import { addDays, dayOf, dayStartMs } from '../../calendar-day.js'
import type { LibraryHealth } from '../../library-health.js'
import type { LibraryDisk, ToldProblem } from '../../library-problems.js'
import { notifyCountText, notifyText } from '../texts.js'
import { freePercentOf } from './record-kinds.js'
import {
  nothing,
  type ReleaseContent,
  type ReleaseContentAsk,
  type ReleaseContentDeps,
  type ReleaseMessageContent,
} from './release-content.js'
import { cutTitle, moreLine, RELEASE_LINES_MAX, type ReleaseWords } from './release-lines.js'

/** A problem that stays is told again after this many days. */
const TELL_AGAIN_DAYS = 7
/** A source that does not answer once may be restarting: it is looked at again before anybody is told. */
const CONFIRM_MS = 5 * 60_000
const GIGA = 1_000_000_000

function keyOf(problem: ToldProblem): string {
  return problem.kind === 'source' ? `source:${problem.source}` : `${problem.kind}:${problem.root}`
}

const freeOf = ({ freeBytes, totalBytes }: LibraryDisk): number => (freeBytes / totalBytes) * 100

function problemsIn({ problems, disks }: LibraryHealth, limit: number): readonly ToldProblem[] {
  const full = disks
    .filter((disk) => freeOf(disk) < limit)
    .map((disk): ToldProblem => ({ ...disk, kind: 'disk' }))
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

/** Whether a good look found that this problem is over. What was not looked at stays as it was. */
function isOver(key: string, health: LibraryHealth, problems: readonly ToldProblem[]): boolean {
  if (problems.some((problem) => keyOf(problem) === key)) return false
  const root = key.slice(key.indexOf(':') + 1)
  if (key.startsWith('folder:')) return !health.unknown.includes(root)
  return key.startsWith('source:') || health.disks.some((disk) => disk.root === root)
}

/**
 * What cannot be read is told only when it failed in two looks some minutes apart; a full disk at once.
 * What the first message says is kept with its window: a later try may answer for one that arrived, so
 * it adds nothing, and leaves out only what is over.
 */
export async function problemsContent(
  { store }: Pick<ReleaseContentDeps, 'store'>,
  { rule, windowEndMs, nowMs, firstTriedMs, health }: ReleaseContentAsk,
): Promise<ReleaseContent> {
  const first = rule.problemsLook?.windowEndMs === windowEndMs ? rule.problemsLook : null
  const again = {
    kind: 'unread',
    why: 'what cannot be read is looked at again',
    retryMs: CONFIRM_MS,
  } as const
  if (first !== null && first.told === undefined && nowMs - first.at < CONFIRM_MS) return again
  const seen = await health()
  const now = problemsIn(seen, freePercentOf(rule.config))
  const forgetBefore = dayStartMs(addDays(dayOf(firstTriedMs), 1 - TELL_AGAIN_DAYS))
  const known = Object.values(rule.problemsTold ?? {}).flatMap((told) => Object.keys(told))
  const solved = [...new Set(known)].filter((key) => isOver(key, seen, now))
  const isNew = (targetId: string, problem: ToldProblem): boolean =>
    (rule.problemsTold?.[targetId]?.[keyOf(problem)] ?? 0) < forgetBefore
  const toSome = (problem: ToldProblem): boolean =>
    rule.config.targetIds.some((targetId) => isNew(targetId, problem))

  const unsure = now.filter((problem) => problem.kind !== 'disk')
  if (first === null && unsure.some(toSome)) {
    const look = { windowEndMs, at: nowMs, keys: unsure.map(keyOf) }
    await store.noteLook(rule.id, { solved, look })
    return again
  }
  const problems =
    first?.told?.filter((problem) => !isOver(keyOf(problem), seen, now)) ??
    now.filter(
      (problem) => problem.kind === 'disk' || (first?.keys.includes(keyOf(problem)) ?? false),
    )
  const messages = rule.config.targetIds.flatMap((targetId): readonly ReleaseMessageContent[] => {
    const news = problems.filter((problem) => isNew(targetId, problem))
    if (news.length === 0) return []
    return [
      {
        targetIds: [targetId],
        after: null,
        wordsIn: (locale) => problemsWords(locale, news),
        subjectIds: [],
        pictured: null,
        told: { kind: 'problems', note: { keys: news.map(keyOf), at: firstTriedMs, forgetBefore } },
      },
    ]
  })
  if (messages.length > 0 && first?.told === undefined) {
    const { at, keys } = first ?? { at: nowMs, keys: [] }
    const look = { windowEndMs, at, keys, told: [...problems] }
    await store.noteLook(rule.id, { solved, look })
  } else if (solved.length > 0) {
    await store.noteLook(rule.id, { solved })
  }
  if (messages.length > 0) {
    return { kind: 'messages', messages, facts: { problems: problems.length } }
  }
  return nothing(
    now.length === 0 ? 'the library has no problem' : 'its problems were told, or are not sure yet',
  )
}
