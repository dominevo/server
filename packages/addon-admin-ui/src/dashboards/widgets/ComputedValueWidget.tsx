/** One number out of several devices. A missing one is said to be missing: it is never drawn as 0. */
import {
  type ComputedTone,
  type ComputedValueSpec,
  readComputedValue,
  readDeviceRule,
} from '@dominevo/types'
import { cn, useDisplayIconResolver } from '@dominevo/ui-library'
import { CircleSlash } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutoWidgets } from '../data/auto-widgets'
import { answerOf, AutoState, MayBeOld, NotAllRead } from './AutoState'
import { numberText } from './number-text'
import { autoName, KIND_ICONS } from './rule-texts'
import { UNKNOWN_ICON } from './TileCard'
import { IconTile, TONE_FILL } from './TileFrame'
import {
  hasRemoved,
  madeOfText,
  noValueText,
  oldNoValueText,
  partialText,
  type ValueAnswer,
  valueIcon,
} from './value-texts'
import { type CoreWidgetProps, textSetting } from './widget-props'

const TONE_TEXT: Readonly<Record<ComputedTone, string>> = {
  normal: 'text-foreground',
  warning: 'text-warning',
  danger: 'text-danger',
}

/** With more characters than this the number would not fit the narrowest cell at full size. */
const ROOMY = 7

export interface ValueNumberProps {
  readonly op: string
  readonly answer: ValueAnswer
  readonly size?: 'tile' | 'preview'
}

export function ValueNumber({ op, answer, size = 'tile' }: ValueNumberProps): ReactNode {
  const { t, i18n } = useTranslation()
  const { value, decimals, tone, total } = answer
  if (value === null) return null
  const text = numberText(value, decimals, i18n.language)
  const unit = op === 'count' ? t('dashboards.value.outOf', { total }) : answer.unit
  const small = text.length + unit.length > ROOMY
  return (
    <p className="flex items-baseline gap-1 whitespace-nowrap">
      <span
        className={cn(
          'font-semibold leading-none tabular-nums',
          size === 'preview' ? 'text-3xl' : small ? 'text-lg leading-6' : 'text-2xl leading-6',
          TONE_TEXT[tone],
        )}
      >
        {text}
      </span>
      {unit !== '' && (
        <span className={cn('font-medium text-foreground-muted', small ? 'text-xs' : 'text-sm')}>
          {unit}
        </span>
      )}
    </p>
  )
}

export interface ValueLineProps {
  readonly op: string
  readonly answer: ValueAnswer
  /** The name above says what it is made of. */
  readonly namedAfterIt?: boolean
  /** It could not be read again. */
  readonly stale?: boolean
  /** A device it is made of was removed. */
  readonly removed?: boolean
}

/** What the number is made of, or what of it is missing. */
export function ValueLine({
  op,
  answer,
  namedAfterIt = false,
  stale = false,
  removed = false,
}: ValueLineProps): ReactNode {
  const { t } = useTranslation()
  const partial = partialText(op, answer, t, removed)
  if (partial !== null) {
    // A narrow card has two lines for it.
    const said = stale && removed ? t('dashboards.value.removed') : partial
    return <NotAllRead>{stale ? `${said} · ${t('dashboards.auto.old')}` : said}</NotAllRead>
  }
  if (stale) return <MayBeOld />
  const said =
    op !== 'count'
      ? namedAfterIt
        ? null
        : madeOfText(op, answer.total, t)
      : answer.total === 0
        ? t('dashboards.auto.noDevice')
        : null
  return said === null ? null : <p className="text-xs leading-4 text-foreground-muted">{said}</p>
}

function iconOf(spec: ComputedValueSpec, unit: string) {
  const rule = spec.op === 'count' ? readDeviceRule(spec.rule) : null
  return rule?.ok ? KIND_ICONS[rule.rule.kind] : valueIcon(spec.op, unit)
}

export function ComputedValueWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t, i18n } = useTranslation()
  const auto = useAutoWidgets()
  const chosenIcon = useDisplayIconResolver()
  const read = auto.readOf(widget.id)
  const answer = answerOf(read, 'value')
  const parsed = readComputedValue(widget.config)
  const title = textSetting(widget, 'title')
  const name =
    title ??
    autoName(widget, { t, language: i18n.language }) ??
    t('dashboards.widget.computed-value')
  if (!parsed.ok) return <AutoState read={null} name={name} />
  if (answer === null) return <AutoState read={read.status === 'ok' ? null : read} name={name} />
  const { look } = widget
  const { op } = parsed.spec
  const removed = hasRemoved(parsed.spec)
  const { value, tone, unit } = answer
  const isPartial = value === null || answer.used < answer.total
  const saysTwoThings = value !== null && isPartial && (auto.stale || removed)
  const isIncomplete = isPartial || auto.stale
  const chosen = look?.icon === undefined ? null : chosenIcon(look.icon)
  // The colour chosen for it gives way to one that warns.
  const fill = TONE_FILL[tone === 'normal' ? (look?.accent ?? 'muted') : tone]
  const icon =
    value === null ? (
      <IconTile icon={CircleSlash} className={UNKNOWN_ICON} />
    ) : (
      <IconTile icon={chosen ?? iconOf(parsed.spec, unit)} className={fill} />
    )
  return (
    <div data-look={value === null ? 'missing' : 'plain'} className="@container h-full bg-surface">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 px-3 py-2.5">
        <div className="@[13rem]:row-span-2">{icon}</div>
        <div className="min-w-0">
          <p
            className={cn(
              look?.title === 'hidden' ? 'sr-only' : 'text-xs leading-3.5 text-foreground-muted',
              // Two things to say under the number take the second line of the name.
              look?.title !== 'hidden' && (saysTwoThings ? 'truncate' : 'line-clamp-2'),
            )}
          >
            {name}
          </p>
          <div className="pt-1">
            <ValueNumber op={op} answer={answer} />
          </div>
        </div>
        {/* What is missing has the whole width of a narrow cell: cut, "2 of 3" would read as something else. */}
        <div
          className={cn(
            'col-start-2',
            isIncomplete && '@max-[13rem]:col-span-2 @max-[13rem]:col-start-1',
          )}
        >
          {value === null && auto.stale ? (
            <NotAllRead>
              <span className="text-foreground">{oldNoValueText(answer, t, removed)}</span>
            </NotAllRead>
          ) : value === null ? (
            <p className="text-xs leading-4 text-foreground">{noValueText(answer, t, removed)}</p>
          ) : (
            <ValueLine
              op={op}
              answer={answer}
              namedAfterIt={title === undefined}
              stale={auto.stale}
              removed={removed}
            />
          )}
        </div>
      </div>
    </div>
  )
}
