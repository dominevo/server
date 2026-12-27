/**
 * media-notify-wishes — the choices on their way to the hub. A page shows a choice at once; when the hub
 * did not take it, the wish is dropped and what the hub holds is back.
 */
import type { AppRule, AppRulesState, RuleOutcome } from '@dominevo/viewer-kit'
import type { NotifyRow, SharedHour, SharedPhones } from './media-notify-model.js'
import type { Translate } from './i18n/index.js'

export type Wish =
  | { readonly kind: 'switch'; readonly kindId: string; readonly on: boolean }
  | { readonly kind: 'hour'; readonly minute: number }
  | { readonly kind: 'phones'; readonly ids: readonly string[] }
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
    if (wish.kind === 'phones') return { ...shown, phones: { kind: 'chosen', ids: wish.ids } }
    const rows = shown.rows.map((row) =>
      row.kind.kindId === wish.kindId ? ({ ...row, status: wish.on ? 'on' : 'off' } as const) : row,
    )
    return { ...shown, rows }
  }, known)
}

/** The rules of the last read, with the newer ones a change answered since. */
export function withNewerRules(
  state: AppRulesState,
  newer: ReadonlyMap<string, AppRule>,
): AppRulesState {
  if (state.status !== 'ready' || newer.size === 0) return state
  const listed = new Set(state.rules.map(({ id }) => id))
  const rules = state.rules.map((rule) => {
    const held = newer.get(rule.id)
    return held !== undefined && held.rev > rule.rev ? held : rule
  })
  return { ...state, rules: [...rules, ...[...newer.values()].filter(({ id }) => !listed.has(id))] }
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
