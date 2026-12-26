/**
 * The moments of a window: the subjects of `detection-intervals.ts`, those that came together
 * joined ("person, package"), and the few of them worth a row of a notification.
 *
 * Pure: no clock, no store, no rule.
 */
import {
  type DetectionCountsInput,
  type ReportedInterval,
  reportedIntervals,
} from './detection-counts.js'

export interface MomentClass {
  readonly className: string
  readonly count: number
}

export interface DetectionMoment {
  readonly startMs: number
  readonly endMs: number
  /** In the order they are said. */
  readonly classes: readonly MomentClass[]
}

/** A subject that starts this soon after another left belongs to the same moment. */
const JOIN_GAP_MS = 10_000
/** And within this from its start: a car parked for hours does not swallow who walks past it. */
const JOIN_SPAN_MS = 120_000
/** The rows of a notification: what the area of a phone shows under the figures without turning pages. */
export const MAIN_MOMENTS = 5

const PERSON = 'person'
/** Who comes first in a sentence and in a row of figures, whatever came more often. */
const CLASS_ORDER: readonly string[] = [PERSON, 'vehicle', 'animal', 'package']

/** Orders classes as they are said and drawn; the ones not named here follow, in the order given. */
export function byClassRank(a: string, b: string): number {
  const rank = (name: string): number => {
    const at = CLASS_ORDER.indexOf(name)
    return at === -1 ? CLASS_ORDER.length : at
  }
  return rank(a) - rank(b)
}

function momentOf(intervals: readonly ReportedInterval[]): DetectionMoment {
  const counts = new Map<string, number>()
  for (const { className } of intervals) counts.set(className, (counts.get(className) ?? 0) + 1)
  return {
    startMs: Math.min(...intervals.map(({ firstSeen }) => firstSeen)),
    endMs: Math.max(...intervals.map(({ lastSeen }) => lastSeen)),
    classes: [...counts]
      .map(([className, count]) => ({ className, count }))
      .toSorted((a, b) => byClassRank(a.className, b.className)),
  }
}

/** Every moment, oldest first. */
export function detectionMoments(input: DetectionCountsInput): readonly DetectionMoment[] {
  const groups: ReportedInterval[][] = []
  for (const own of reportedIntervals(input).toSorted((a, b) => a.firstSeen - b.firstSeen)) {
    const open = groups.at(-1)
    const start = open?.[0]?.firstSeen
    const end = Math.max(...(open ?? []).map(({ lastSeen }) => lastSeen))
    const joins =
      start !== undefined &&
      own.firstSeen - start <= JOIN_SPAN_MS &&
      own.firstSeen <= end + JOIN_GAP_MS
    if (open !== undefined && joins) open.push(own)
    else groups.push([own])
  }
  return groups.map(momentOf)
}

const hasPerson = ({ classes }: DetectionMoment): boolean =>
  classes.some(({ className }) => className === PERSON)
const lengthOf = ({ startMs, endMs }: DetectionMoment): number => endMs - startMs

/** The last moment with a person: the one a closed notification names, and the opened one draws. */
export const lastPersonMoment = (
  moments: readonly DetectionMoment[],
): DetectionMoment | undefined => moments.findLast(hasPerson)

/**
 * The moments worth a row, oldest first: the last one with a person, the longest of each class,
 * then the ones with a person before the others, longest first.
 */
export function mainMoments(
  moments: readonly DetectionMoment[],
  most: number = MAIN_MOMENTS,
): readonly DetectionMoment[] {
  const longest = moments.toSorted((a, b) => lengthOf(b) - lengthOf(a))
  const classes = [
    ...new Set(moments.flatMap((moment) => moment.classes.map(({ className }) => className))),
  ].toSorted(byClassRank)
  const lastPerson = lastPersonMoment(moments)
  const wanted = [
    ...(lastPerson === undefined ? [] : [lastPerson]),
    ...classes.flatMap(
      (own) =>
        longest.find((moment) => moment.classes.some(({ className }) => className === own)) ?? [],
    ),
    ...longest.filter(hasPerson),
    ...longest,
  ]
  const kept = new Set([...new Set(wanted)].slice(0, most))
  return moments.filter((moment) => kept.has(moment))
}
