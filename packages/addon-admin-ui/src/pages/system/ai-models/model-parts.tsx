/** The small pieces the models page repeats: where a model runs, what it costs, one ability row. */
import { Badge, formatLocaleDateTime } from '@dominevo/ui-library'
import { Cloud, House, Server } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AccountCost, AiModel, Obstacle, PageAbility } from './model-facts'

export type Translate = (key: string, fallback: string, vars?: Record<string, unknown>) => string

/** A finger needs 40 px: the library's small controls grow on a phone. */
export const TAP = 'max-sm:h-10'
export const TAP_SQUARE = 'max-sm:h-10 max-sm:w-10'
export const ROWS = 'rounded-lg border border-border'
export const ROW = 'flex min-h-12 items-center border-b border-border last:border-b-0'

const LABELS: Readonly<Record<PageAbility, readonly [string, string]>> = {
  chat: ['aiModels.abilityChat', 'Chat'],
  pictures: ['aiModels.abilityPictures', 'Photos'],
  'home-questions': ['aiModels.abilityHome', 'Home'],
  'home-changes': ['aiModels.abilityChanges', 'Changes'],
}

const MEANINGS: Readonly<Record<PageAbility, readonly [string, string]>> = {
  chat: ['aiModels.meansChat', 'Answers in writing'],
  pictures: ['aiModels.meansPictures', 'Looks at the photos it is given'],
  'home-questions': ['aiModels.meansHome', 'Answers about the state of the home'],
  'home-changes': ['aiModels.meansChanges', 'Proposes a command for you to confirm'],
}

export function abilityLabel(ability: PageAbility, t: Translate): string {
  return t(...LABELS[ability])
}

export function abilityMeaning(ability: PageAbility, t: Translate): string {
  return t(...MEANINGS[ability])
}

export function costLabel(cost: Exclude<AccountCost, null>, t: Translate): string {
  return cost === 'paid'
    ? t('aiModels.paid', 'Paid')
    : t('aiModels.freeOnly', 'Free quota only')
}

export function obstacleLine(obstacle: Obstacle, t: Translate): string {
  if (obstacle === 'secret-unavailable') {
    return t(
      'aiModels.secretUnavailable',
      'Its key cannot be read: unlock it in System → Secrets.',
    )
  }
  if (obstacle === 'reach-unknown') {
    return t('aiModels.reachUnknown', 'Not known yet whether its text leaves your home.')
  }
  return obstacle === 'quota-not-declared'
    ? t(
        'aiModels.quotaNotDeclared',
        'Its account keeps to the free quota, and none is set in Providers.',
      )
    : t('aiModels.addressUnknown', 'The hub cannot tell where it sends the text.')
}

/** `null` = the account does not rest, or its count could not be read. */
export function restingLine(model: Pick<AiModel, 'provider'>, t: Translate): string | null {
  const state = model.provider?.quotaState
  if (state === null || state === undefined || !state.resting) return null
  return state.restingUntil === null
    ? t('aiModels.resting', 'Resting: quota used up')
    : t('aiModels.restingUntil', 'Resting until {{when}}', {
        when: formatLocaleDateTime(state.restingUntil, { dateStyle: 'short', timeStyle: 'short' }),
      })
}

export function Where({ model }: { readonly model: AiModel }): ReactElement {
  const { t } = useTranslation()
  const Icon = model.online === null ? Server : model.online ? Cloud : House
  return (
    <span className="inline-flex min-w-0 items-center gap-1 align-middle text-foreground-muted">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {model.where === '' ? t('aiModels.whereUnknown', 'Not known') : model.where}
      </span>
    </span>
  )
}

export function Cost({ cost }: { readonly cost: AccountCost }): ReactElement | null {
  const { t } = useTranslation()
  if (cost === null) return null
  return (
    <Badge variant={cost === 'paid' ? 'warning' : 'default'} size="sm">
      {costLabel(cost, t)}
    </Badge>
  )
}

export interface RestingProps {
  readonly model: AiModel
  /** Without the time, where a phone's row has no room for it. */
  readonly short?: boolean
}

export function Resting({ model, short = false }: RestingProps): ReactElement | null {
  const { t } = useTranslation()
  const line = restingLine(model, t)
  return line === null ? null : (
    <Badge variant="warning" size="sm" style="outline">
      {short ? t('aiModels.restingShort', 'Resting') : line}
    </Badge>
  )
}

export interface AbilityRowProps {
  readonly ability: PageAbility
  readonly note: string
  readonly children?: ReactNode
}

/** A whole row to tap: the label carries the control at its end. */
export function AbilityRow({ ability, note, children }: AbilityRowProps): ReactElement {
  const { t } = useTranslation()
  return (
    <label className={`${ROW} gap-3 px-3`}>
      <span className="min-w-0 flex-1 py-1 text-sm">
        {abilityLabel(ability, t)}
        <span className="block text-xs text-foreground-muted">{note}</span>
      </span>
      {children}
    </label>
  )
}
