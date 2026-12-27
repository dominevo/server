/** What is out since some days and still has no file: each release once, when the days are over. */
import type { Locale } from '@dominevo/types'
import { addDays, dayOf, dayStartMs } from '../../calendar-day.js'
import type { FollowRelease } from '../../follow-service.js'
import type { TitlesBlock } from '../../library-problems.js'
import { titleKeyOf } from '../title-key.js'
import { notifyText } from '../texts.js'
import { CONFIRM_MS, folderLine, tellAgainBefore } from './problems-content.js'
import { missingDaysOf } from './record-kinds.js'
import { releaseSubjectId } from './release-audience.js'
import {
  nothing,
  picturedOf,
  type ReleaseContent,
  type ReleaseContentAsk,
  type ReleaseContentDeps,
  type ReleaseMessageContent,
  targetsByStart,
} from './release-content.js'
import {
  moreLine,
  namesOrCount,
  RELEASE_LINES_MAX,
  type ReleaseWords,
  shortDay,
} from './release-lines.js'
import type { MissingLook } from './release-store.js'
import { groupReleases, type ReleaseGroup, releaseLine } from './release-text.js'

/** A phone that was away for longer is told only of the last ones. */
const MADE_UP_DAYS = 30
const RETRY_FOLDER_MS = 60 * 60_000
/** How soon it is looked whether another scan ended. */
const RETRY_SCAN_MS = 15 * 60_000
/** A folder that is back is scanned at once; only when that takes this long is somebody told. */
const SCAN_LATE_MS = 6 * 60 * 60_000
/** In `problemsTold`: that what is missing cannot be checked. */
const BLOCK_KEY = 'check'

/** One group per title, dated by the first of its releases. */
function byTitle(releases: readonly FollowRelease[]): readonly ReleaseGroup[] {
  const titles = new Map<string, ReleaseGroup>()
  for (const group of groupReleases(releases)) {
    const held = titles.get(group.title.followId)
    titles.set(
      group.title.followId,
      held === undefined ? group : { ...held, episodes: [...held.episodes, ...group.episodes] },
    )
  }
  return [...titles.values()]
}

function missingWords(
  locale: Locale,
  groups: readonly ReleaseGroup[],
  today: string,
): ReleaseWords {
  const shown = groups.slice(0, RELEASE_LINES_MAX).map((group) => {
    const since = notifyText(locale, 'release.missing.since', {
      day: shortDay(locale, group.day, today),
    })
    return `${releaseLine(locale, group)} · ${since}`
  })
  const names = groups.map(({ name }) => name)
  const what = namesOrCount(locale, names, 'release.titles')
  return {
    title: notifyText(locale, 'release.missing.title', { what }),
    body: [...shown, ...moreLine(locale, groups.length - shown.length)].join('\n'),
  }
}

/** That what is missing cannot be checked, to the phones that were not told this week. */
function blockMessages(
  { rule, firstTriedMs }: ReleaseContentAsk,
  block: TitlesBlock,
): ReleaseContent {
  const forgetBefore = tellAgainBefore(firstTriedMs)
  const targetIds = rule.config.targetIds.filter(
    (id) => (rule.problemsTold?.[id]?.[BLOCK_KEY] ?? 0) < forgetBefore,
  )
  if (targetIds.length === 0) return nothing('that it cannot be checked was told this week')
  const message: ReleaseMessageContent = {
    targetIds,
    after: null,
    wordsIn: (locale) => ({
      title: notifyText(locale, 'release.missing.blockTitle'),
      body: folderLine(locale, block),
    }),
    subjectIds: [],
    pictured: null,
    told: { kind: 'problems', note: { keys: [BLOCK_KEY], at: firstTriedMs, forgetBefore } },
  }
  return { kind: 'messages', messages: [message], facts: { blocked: 1 } }
}

/**
 * Told only when it lasts. A window that said it does not say the list too, nor the other way round: a
 * later try may answer for a message that arrived. What is missing is told once the folder is back.
 */
async function blockedContent(
  { store }: Pick<ReleaseContentDeps, 'store'>,
  ask: ReleaseContentAsk,
  look: MissingLook | null,
  block: TitlesBlock,
  isScanHiccup: boolean,
): Promise<ReleaseContent> {
  const { rule, windowEndMs, nowMs } = ask
  const isSame = look?.block?.root === block.root && look.block.why === block.why
  const at = isSame ? look.at : nowMs
  const says = look?.says === undefined ? {} : { says: look.says }
  if (!isSame) await store.noteMissingLook(rule.id, { windowEndMs, at, block, ...says })
  const why = 'not all of the library could be read, so what is missing is not known'
  const lastsMs = block.why === 'unscanned' ? SCAN_LATE_MS : CONFIRM_MS
  // Another scan has to say the same first, however long that takes.
  if (look?.says === undefined && isScanHiccup) {
    return { kind: 'unread', why, retryMs: RETRY_SCAN_MS }
  }
  if (look?.says === undefined && nowMs - at < lastsMs) {
    return { kind: 'unread', why, retryMs: Math.min(lastsMs, RETRY_FOLDER_MS) }
  }
  const content = look?.says === 'list' ? null : blockMessages(ask, block)
  if (content?.kind !== 'messages') return { kind: 'unread', why, retryMs: RETRY_FOLDER_MS }
  await store.noteMissingLook(rule.id, { windowEndMs, at, block, says: 'block' })
  return content
}

/**
 * The releases that reached the chosen number of days since each phone was last told, or since there was
 * last nothing to tell it. A movie whose date was learned after its day counts from when it was learned. What was already out for longer when the rule was switched on is not told.
 * While a folder or a source cannot be read, which file is missing is not known: that is what the phones are told, at
 * most once a week, and no phone moves.
 */
export async function missingContent(
  deps: Pick<ReleaseContentDeps, 'seesOf' | 'stoppedBy' | 'store'>,
  ask: ReleaseContentAsk,
): Promise<ReleaseContent> {
  const { rule, windowEndMs, nowMs, firstTriedMs, calendar, health } = ask
  const afterDays = missingDaysOf(rule.config)
  const to = addDays(dayOf(firstTriedMs), -afterDays)
  const oldest = addDays(to, -MADE_UP_DAYS)
  const starts = [...targetsByStart(rule)].map(([after, targetIds]) => {
    const from = addDays(dayOf(after), 1)
    return { after, targetIds, from: from > oldest ? from : oldest }
  })
  const [from] = starts.map((start) => start.from).toSorted()
  if (from === undefined || from > to) return nothing('no release reached that many days')
  const look = rule.missingLook?.windowEndMs === windowEndMs ? rule.missingLook : null
  if (look?.says === 'block' && look.block !== null) return blockMessages(ask, look.block)
  const { titlesBlock, isScanHiccup } = await health()
  if (titlesBlock !== null) return blockedContent(deps, ask, look, titlesBlock, isScanHiccup)
  const sees = await deps.seesOf(rule.ownerUserId)
  const stopped = new Set(await deps.stoppedBy(rule.ownerUserId))
  const missing = (await (await calendar()).missing({ from, to, afterDays }, sees)).filter(
    ({ title }) => !stopped.has(titleKeyOf(title.kind, title.tmdbId)),
  )
  const today = dayOf(nowMs)
  const until = dayStartMs(to)
  const messages = starts.flatMap((start): readonly ReleaseMessageContent[] => {
    const groups = byTitle(missing.filter(({ waitedFrom }) => waitedFrom >= start.from))
    const [only, ...others] = groups
    if (only === undefined) return []
    return [
      {
        targetIds: start.targetIds,
        after: start.after,
        wordsIn: (locale) => missingWords(locale, groups, today),
        subjectIds: groups.map(({ title }) => releaseSubjectId(title)),
        pictured:
          others.length > 0 ? null : picturedOf(releaseSubjectId(only.title), only.libraryItemId),
        told: { kind: 'until', until },
      },
    ]
  })
  const owed = new Set(messages.flatMap(({ targetIds }) => targetIds ?? []))
  const quiet = rule.config.targetIds.filter((id) => !owed.has(id))
  if (quiet.length > 0) await deps.store.moveOn(rule.id, quiet, until)
  const isListed = messages.length > 0
  if (isListed || (rule.missingLook?.block ?? null) !== null) {
    const says = isListed ? { says: 'list' as const } : {}
    await deps.store.noteMissingLook(rule.id, { windowEndMs, at: nowMs, block: null, ...says })
  }
  return isListed
    ? { kind: 'messages', messages, facts: { messages: messages.length } }
    : nothing('nothing that came out is missing')
}
