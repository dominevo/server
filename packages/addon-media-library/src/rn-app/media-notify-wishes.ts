/**
 * media-notify-wishes — the choices on their way to the hub. A page shows a choice at once; when the hub
 * did not take it, the wish is dropped and what the hub holds is back.
 */
import type { AppRule, AppRulesState, RuleOutcome } from '@dominevo/viewer-kit'
import type { NotifyRow, PhoneChoice, SharedHour, SharedPhones } from './media-notify-model.js'
import type { Translate } from './i18n/index.js'

export type Wish =
  | { readonly kind: 'switch'; readonly kindId: string; readonly on: boolean }
  | { readonly kind: 'hour'; readonly minute: number }
  | ({ readonly kind: 'phones' } & PhoneChoice)
export type PendingWish = Wish & { readonly token: number }

export interface NotifyShown {
  readonly rows: readonly NotifyRow[]
  readonly hour: SharedHour
  readonly phones: SharedPhones
}

/** What is known with the wishes on top; the last one wins. */
export function withWishes(known: NotifyShown, wishes: readonly Wish[]): NotifyShown {
  return wishes.reduce<NotifyShown>((shown, wish) => {
    if (wish.kind === 'hour') return { ...shown, hour: { kind: 'same', minute: wish.minute } }
    if (wish.kind === 'phones') {
      const held = 'ids' in shown.phones ? shown.phones.ids : []
      const ids = [...wish.ids, ...held.filter((id) => !wish.offered.has(id))]
      return { ...shown, phones: { kind: 'chosen', ids } }
    }
    const rows = shown.rows.map((row) =>
      row.kind.kindId === wish.kindId ? ({ ...row, status: wish.on ? 'on' : 'off' } as const) : row,
    )
    return { ...shown, rows }
  }, known)
}

/** A rule as a change answered it, and the list that was shown then. */
export interface AnsweredRule {
  readonly rule: AppRule
  /** `null`: no list was known. */
  readonly over: readonly AppRule[] | null
}

export const rulesOf = (state: AppRulesState): readonly AppRule[] | null =>
  state.status === 'ready' ? state.rules : null

/**
 * The rules of the list, with the ones a change answered over it. They hold only while that same list is
 * shown: the kit drops the reads that were under way at a change, so any other list is as new as the
 * change or newer, and one that lacks the rule, or has it at a lower revision, says it was deleted.
 */
export function withAnsweredRules(
  state: AppRulesState,
  answered: ReadonlyMap<string, AnsweredRule>,
): AppRulesState {
  if (state.status !== 'ready') return state
  const held = new Map(
    [...answered.values()]
      .filter(({ over }) => over === state.rules)
      .map(({ rule }) => [rule.id, rule]),
  )
  if (held.size === 0) return state
  const listed = new Set(state.rules.map(({ id }) => id))
  const added = [...held.values()].filter(({ id }) => !listed.has(id))
  return { ...state, rules: [...state.rules.map((rule) => held.get(rule.id) ?? rule), ...added] }
}

export interface FailedChange {
  readonly label: string
  readonly outcome: RuleOutcome
}

const isMade = ({ kind }: RuleOutcome): boolean => kind === 'saved' || kind === 'done'

export const failedOf = (results: readonly FailedChange[]): readonly FailedChange[] =>
  results.filter(({ outcome }) => !isMade(outcome))

function reasonOf(t: Translate, outcome: RuleOutcome): string {
  switch (outcome.kind) {
    case 'conflict':
      return t('media.notify.why.conflict')
    case 'not-found':
      return t('media.notify.why.gone')
    case 'no-answer':
      return t('media.notify.why.noAnswer')
    case 'refused':
      return outcome.message === '' ? t('media.notify.why.refused') : outcome.message
    case 'invalid': {
      const said = [...outcome.issues.values()].flat().join(' ')
      return said === '' ? t('media.notify.why.refused') : said
    }
    case 'saved':
    case 'done':
      return ''
  }
}

export interface NotifyNotice {
  readonly title: string
  readonly message: string
}

/** What to tell about the changes that were not made; `null` when all were. */
export function failureNotice(t: Translate, results: readonly FailedChange[]): NotifyNotice | null {
  const failed = failedOf(results)
  if (failed.length === 0) return null
  return {
    title: t('media.notify.notSaved', { names: failed.map(({ label }) => label).join(', ') }),
    message: [...new Set(failed.map(({ outcome }) => reasonOf(t, outcome)))].join(' '),
  }
}
