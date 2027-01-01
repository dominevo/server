/** The kinds of release notification and their form. */
import type { ConfigField, Locale, RuleKind } from '@dominevo/types'
import { MEDIA_FEATURE } from '../people.js'
import { TARGETS_MAX } from '../record-kinds.js'
import { notifyCountText, notifyText } from '../texts.js'
import {
  defaultConfigOf,
  FREE_PERCENTS,
  IDLE_DAYS,
  isAdminKind,
  MISSING_DAYS,
  RELEASE_KINDS,
  type ReleaseConfig,
  type ReleaseKind,
  sendTimeOf,
} from './record-kinds.js'

const KIND_IDS: Readonly<Record<ReleaseKind, string>> = {
  tomorrow: 'releases-tomorrow',
  week: 'releases-week',
  news: 'release-news',
  announced: 'season-announced',
  dated: 'season-dated',
  unwatched: 'unwatched-reminder',
  missing: 'releases-missing',
  problems: 'library-problems',
}
const ICONS: Readonly<Record<ReleaseKind, string>> = {
  tomorrow: 'calendar-days',
  week: 'calendar-days',
  news: 'bell',
  announced: 'bell',
  dated: 'calendar-days',
  unwatched: 'film',
  missing: 'search',
  problems: 'triangle-alert',
}
const DAYS_IN_WEEK = 7
/** A Sunday: day 0 of a schedule. */
const A_SUNDAY = { year: 2026, month: 0, date: 4 } as const

export function kindIdOf(kind: ReleaseKind): string {
  return KIND_IDS[kind]
}

export function releaseKindOf(kindId: string): ReleaseKind | null {
  return RELEASE_KINDS.find((kind) => KIND_IDS[kind] === kindId) ?? null
}

interface Choice {
  readonly key: 'idleDays' | 'missingDays' | 'freePercent'
  readonly values: readonly string[]
  readonly unit: 'form.days' | 'form.percent'
}

const CHOICES: Readonly<Partial<Record<ReleaseKind, Choice>>> = {
  unwatched: { key: 'idleDays', values: IDLE_DAYS, unit: 'form.days' },
  missing: { key: 'missingDays', values: MISSING_DAYS, unit: 'form.days' },
  problems: { key: 'freePercent', values: FREE_PERCENTS, unit: 'form.percent' },
}

/** What a kind asks besides the hour and the phones. */
function choiceFields(locale: Locale, kind: ReleaseKind): readonly ConfigField[] {
  const choice = CHOICES[kind]
  if (choice === undefined) return []
  const { key, values, unit } = choice
  return [
    {
      type: 'select',
      key,
      label: notifyText(locale, `form.${key}`),
      description: notifyText(locale, `form.${key}Help`),
      options: values.map((value) => ({
        value,
        label:
          unit === 'form.days'
            ? notifyCountText(locale, unit, Number(value))
            : notifyText(locale, unit, { count: value }),
      })),
      required: true,
    },
  ]
}

export function releaseKind(locale: Locale, kind: ReleaseKind): RuleKind {
  const text = (key: string): string => notifyText(locale, `release.${kind}.${key}`)
  const form = (key: string): string => notifyText(locale, `form.${key}`)
  return {
    kindId: kindIdOf(kind),
    label: text('label'),
    description: text('description'),
    help: text('help'),
    icon: ICONS[kind],
    level: 'personal',
    ...(isAdminKind(kind) ? { audience: 'admin' as const } : {}),
    cardinality: 'one-per-person',
    feature: MEDIA_FEATURE,
    canCreate: false,
    canTest: false,
    targetFields: ['targetIds'],
    defaults: { ...defaultConfigOf(kind) },
    form: {
      sections: [
        {
          id: 'when',
          title: form('whenSection'),
          fields: [
            {
              type: 'schedule',
              key: 'schedule',
              label: form('sendAt'),
              description: text('sendAtHelp'),
              mode: 'times',
              required: true,
            },
            ...choiceFields(locale, kind),
          ],
        },
        {
          id: 'recipients',
          title: form('recipientsSection'),
          fields: [
            {
              type: 'notification-target-multiselect',
              key: 'targetIds',
              label: form('recipients'),
              description: form('recipientsHelp'),
              maxItems: TARGETS_MAX,
            },
          ],
        },
      ],
    },
  }
}

/** "Every day at 19:00", "Sunday at 19:00". */
export function releaseSummary(locale: Locale, kind: ReleaseKind, config: ReleaseConfig): string {
  const sent = sendTimeOf(kind, config)
  if (typeof sent === 'string') return notifyText(locale, `form.${sent}`)
  const { days, minute } = sent
  const { year, month, date } = A_SUNDAY
  const clock = new Date(year, month, date, 0, minute)
  const time = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(clock)
  if (days.length === DAYS_IN_WEEK) return notifyText(locale, 'release.everyDay', { time })
  const names = days.map((day) =>
    new Intl.DateTimeFormat(locale, { weekday: days.length === 1 ? 'long' : 'short' }).format(
      new Date(year, month, date + day),
    ),
  )
  return notifyText(locale, 'release.someDays', { days: names.join(', '), time })
}
