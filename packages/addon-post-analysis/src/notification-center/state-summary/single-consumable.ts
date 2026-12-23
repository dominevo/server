/**
 * The summary of ONE consumable, as a plain sentence (planning#1498).
 *
 * When the whole summary is exactly one item, a heading, a device line and a
 * bullet only repeat what the title says, and the text is also spoken aloud.
 * So the text is one or two sentences: no heading, no bullet, no symbol, no
 * newline. Pure: the facts the history gave come in as a parameter.
 *
 * `item.since` is when the alert episode began, which for a measured item is
 * when it went LOW. It never stands for the moment an item ran out: that moment
 * is the history's, and when it is not known the sentence says "flagged since",
 * which stays true.
 */
import type { NcTextCatalog } from '../text-catalog.js'
import { ncOnDayText, ncSinceText } from '../when-text.js'
import { isEmptyLevel, type NcConsumableHistoryFacts } from './consumable-history.js'
import { isEmptyReading, type NcStateItem } from './state-model.js'

export interface NcSingleConsumableInput {
  readonly texts: NcTextCatalog
  readonly item: NcStateItem
  readonly nowMs: number
  readonly timeZone?: string | undefined
  /** What the history knew; absent (unreadable, slow, no series) = only the item's own facts. */
  readonly facts?: NcConsumableHistoryFacts | undefined
  /** Names to put in front; absent = the rule is pinned to this item and the title names it. */
  readonly names?: { readonly device: string; readonly item: string } | undefined
}

type NcSingleForm = 'tank' | 'tank-full' | 'product' | 'bin' | 'part'

/** The form the summary line keys on: an item that names none is a part. */
function singleFormOf(item: NcStateItem): NcSingleForm {
  switch (item.params['form']) {
    case 'tank':
      return item.params['attention'] === 'full' ? 'tank-full' : 'tank'
    case 'product':
    case 'bin':
      return item.params['form']
    default:
      return 'part'
  }
}

/** Italian elides the article before 8, 11 and 80-89: "all'8%", "all'11%", "al 7%". */
function elidesBefore(language: string, percent: number): boolean {
  return language === 'it' && (percent === 8 || percent === 11 || (percent >= 80 && percent < 90))
}

function levelAtText(texts: NcTextCatalog, level: number): string {
  const percent = Math.round(level)
  return texts.text({
    key: elidesBefore(texts.language, percent)
      ? 'summary.single.level.at.elided'
      : 'summary.single.level.at',
    vars: { percentage: String(percent) },
  })
}

/** The item's measured level: the last reading, else the percentage its episode was worded with. */
function levelOf(item: NcStateItem): number | null {
  const level = item.reading?.level
  if (level !== undefined) return level
  const percentage = Number(item.params['percentage'])
  return item.params['percentage'] !== undefined && Number.isFinite(percentage) ? percentage : null
}

/** The first sentence: the state, and since when it is true. */
function stateSentence(input: NcSingleConsumableInput, form: NcSingleForm): string {
  const { texts, item, nowMs, timeZone, facts } = input
  const at = (atMs: number): string => ncSinceText({ texts, atMs, nowMs, timeZone })
  const since = item.since ?? nowMs
  const level = levelOf(item)
  const base = 'summary.single.consumable'
  if (form === 'tank-full' || form === 'bin') {
    const vars = {
      since: at(since),
      ...(level !== null ? { levelAt: levelAtText(texts, level) } : {}),
    }
    return texts.text({ key: `${base}.${form}${level !== null ? '.measured' : ''}`, vars })
  }
  if (form === 'part') {
    // A worn part is "to replace"; a measured one still above zero is running low.
    if (level === null || isEmptyLevel(level)) {
      return texts.text({ key: `${base}.part`, vars: { since: at(since) } })
    }
    return texts.text({
      key: `${base}.low.measured`,
      vars: { since: at(since), levelAt: levelAtText(texts, level) },
    })
  }
  if (isEmptyReading(item.reading)) {
    const emptySince = facts?.emptySince
    return emptySince !== undefined && emptySince <= nowMs
      ? texts.text({ key: `${base}.${form}.empty`, vars: { since: at(emptySince) } })
      : texts.text({ key: `${base}.${form}.empty.flagged`, vars: { since: at(since) } })
  }
  if (level !== null) {
    return texts.text({
      key: `${base}.low.measured`,
      vars: { since: at(since), levelAt: levelAtText(texts, level) },
    })
  }
  return texts.text({ key: `${base}.low`, vars: { since: at(since) } })
}

/** The second sentence, for the forms that are refilled, when the history knows it. */
function refillSentence(input: NcSingleConsumableInput, form: NcSingleForm): string | undefined {
  const refilledAt = input.facts?.refilledAt
  if (refilledAt === undefined || refilledAt > input.nowMs) return undefined
  if (form !== 'tank' && form !== 'product') return undefined
  return input.texts.text({
    key: `summary.single.consumable.refilled.${form}`,
    vars: {
      on: ncOnDayText({
        texts: input.texts,
        atMs: refilledAt,
        nowMs: input.nowMs,
        timeZone: input.timeZone,
      }),
    },
  })
}

export function singleConsumableText(input: NcSingleConsumableInput): string {
  const form = singleFormOf(input.item)
  const sentence = [stateSentence(input, form), refillSentence(input, form)]
    .filter((part): part is string => part !== undefined)
    .join(' ')
  if (input.names === undefined) return sentence
  return input.texts.text({
    key: 'summary.single.name',
    vars: { device: input.names.device, item: input.names.item, sentence },
  })
}
