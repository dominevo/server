/**
 * One scope axis of a rule — its devices, or its detection classes — as ONE
 * field (D641, operator ruling 2026-09-26): a segmented pre-selector
 * "All | Only these | All except these" and, for the two list modes, ONE
 * list underneath. The two stored lists never sit side by side again.
 *
 * The control is the ui-library `ScopeSelector` (D1138): the strip is its
 * choices and the list under Only / Except is the selection shell (search, one
 * Filters button, the list scrolling inside its box, the picked items always in
 * view with a remove). The caller says WHICH list (`pick`), so devices and
 * classes each keep their own items, noun and grouping; a list of typed labels
 * is a `custom` control.
 *
 * The decisions are `rule-scope-model.ts` (shared with the viewer,
 * byte-identical); this file draws them:
 *
 *  - All draws no list at all — there is nothing to pick.
 *  - A mode switch moves nothing: the list left behind stays in the draft, and
 *    what Save will clear is SAID under the list, never done quietly.
 *  - A legacy rule carrying BOTH lists opens in Only with a one-line notice
 *    naming its exclusions and a "Remove exclusions" action (D49): they are
 *    never dropped by a read or a save, only by the operator.
 *  - "All except these" is offered only when the hub serves the matching
 *    exclude condition (`exceptOffered`): a hub that does not know it would
 *    strip the key and the rule would silently include what the operator
 *    excluded.
 */

import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, ScopeSelector, type ScopeListProps } from '@dominevo/ui-library'
import {
  RULE_SCOPE_MODES,
  type RuleScopeDraft,
  type RuleScopeId,
  type RuleScopeMode,
  removeRuleScopeExclusions,
  ruleScopeClearedOnSave,
  ruleScopeLegacyExclusions,
  ruleScopeList,
  setRuleScopeList,
  switchRuleScopeMode,
} from './rule-scope-model'

/** The list mode a list is drawn for. */
export type RuleScopeListMode = Exclude<RuleScopeMode, 'all'>

/** The pre-selector's words: English fallbacks for `ruleScope.mode.<mode>` (en + it). */
export const RULE_SCOPE_MODE_LABEL: Readonly<Record<RuleScopeMode, string>> = {
  all: 'All',
  only: 'Only these',
  except: 'All except these',
}

/** What one scope field lists — the key of its plural and "every …" words. */
export type RuleScopeAxis = 'devices' | 'classes' | 'zones' | 'faces' | 'labels' | 'calendars'

/** English fallbacks for `ruleScope.items.<axis>` and `ruleScope.every.<axis>`. */
const AXIS_WORDS: Readonly<
  Record<RuleScopeAxis, { readonly items: string; readonly every: string }>
> = {
  devices: { items: 'devices', every: 'Every device — no restriction.' },
  classes: { items: 'classes', every: 'Every class — no restriction.' },
  zones: { items: 'zones', every: 'Every zone — no restriction.' },
  faces: { items: 'faces', every: 'Every face — no restriction.' },
  labels: { items: 'labels', every: 'Every label — no restriction.' },
  calendars: { items: 'calendars', every: 'Every calendar — no restriction.' },
}

/** English fallbacks for `ruleScope.groupBy.*`: what a non-device list groups by. */
const GROUP_BY_WORDS: Readonly<Record<RuleScopeAxis, string>> = {
  devices: 'Area',
  classes: 'Category',
  zones: 'Camera',
  faces: 'Group',
  labels: 'Group',
  calendars: 'Group',
}

/** What a list mode draws; the field adds the value and the change. */
export type RuleScopePick<Id extends RuleScopeId> =
  | {
      readonly kind: 'list'
      readonly list: Omit<ScopeListProps<Id>, 'value' | 'onChange'>
    }
  | {
      readonly kind: 'custom'
      readonly render: (value: readonly Id[], onChange: (next: Id[]) => void) => ReactNode
    }

export interface RuleScopeSelectorProps<Id extends RuleScopeId> {
  readonly draft: RuleScopeDraft<Id>
  readonly onChange: (next: RuleScopeDraft<Id>) => void
  /** The hub serves the exclude condition for this axis and trigger. */
  readonly exceptOffered: boolean
  /** What the field lists — the choices' accessible name and sentences. */
  readonly plural: RuleScopeAxis
  /** The list (or typed control) under the active list mode. */
  readonly pick: (mode: RuleScopeListMode) => RuleScopePick<Id>
  /** An id as the notices name it (a device's name, a class's label). */
  readonly describe: (id: Id) => string
  readonly testId?: string
}

export function RuleScopeSelector<Id extends RuleScopeId>({
  draft,
  onChange,
  exceptOffered,
  plural,
  pick,
  describe,
  testId,
}: RuleScopeSelectorProps<Id>) {
  const { t } = useTranslation()
  // `{{items}}` is filled here as well as by i18next: an i18n instance that has
  // not initialised (a test, a first paint) returns the fallback UNinterpolated.
  const withItems = (key: string, fallback: string, value: string): string =>
    t(key, { items: value, defaultValue: fallback }).replaceAll('{{items}}', value)
  const items = t(`ruleScope.items.${plural}`, AXIS_WORDS[plural].items)
  // What the list groups by: devices by area (the default); a zone by camera, a class by category.
  const groupLabel =
    plural === 'devices'
      ? undefined
      : t(
          `ruleScope.groupBy.${plural === 'zones' || plural === 'classes' ? plural : 'other'}`,
          GROUP_BY_WORDS[plural],
        )
  const modes = RULE_SCOPE_MODES.filter(
    (mode) => mode !== 'except' || exceptOffered || draft.mode === 'except',
  )
  const legacy = ruleScopeLegacyExclusions(draft)
  const cleared = ruleScopeClearedOnSave(draft)
  const listMode: RuleScopeListMode | null = draft.mode === 'all' ? null : draft.mode
  const chosen = listMode === null ? null : pick(listMode)
  const value = ruleScopeList(draft)
  const change = (next: Id[]): void => onChange(setRuleScopeList(draft, next))

  const notices = (
    <>
      {legacy.length > 0 && (
        <p className="text-caption text-warning" data-testid="scope-legacy-exclusions">
          {withItems(
            'ruleScope.legacy',
            'This rule also excludes {{items}} — kept when you save.',
            legacy.map(describe).join(', '),
          )}{' '}
          <Button
            variant="unstyled"
            type="button"
            className="underline hover:no-underline"
            onClick={() => onChange(removeRuleScopeExclusions(draft))}
          >
            {t('ruleScope.removeExclusions', 'Remove exclusions')}
          </Button>
        </p>
      )}
      {cleared.length > 0 && (
        <p className="text-caption text-foreground-subtle" data-testid="scope-cleared-on-save">
          {withItems(
            'ruleScope.cleared',
            'Saving in this mode clears {{items}} from the rule.',
            cleared.map(describe).join(', '),
          )}
        </p>
      )}
    </>
  )

  return (
    <ScopeSelector<Id, RuleScopeMode>
      options={modes.map((mode) => ({
        id: mode,
        label: t(`ruleScope.mode.${mode}`, RULE_SCOPE_MODE_LABEL[mode]),
        testId: `scope-mode-${mode}`,
      }))}
      active={draft.mode}
      onActiveChange={(mode) => onChange(switchRuleScopeMode(draft, mode))}
      ariaLabel={withItems('ruleScope.which', 'Which {{items}}', items)}
      allNote={t(`ruleScope.every.${plural}`, AXIS_WORDS[plural].every)}
      {...(chosen?.kind === 'list'
        ? {
            list: {
              ...(groupLabel !== undefined ? { groupLabel } : {}),
              ...chosen.list,
              value,
              onChange: change,
            },
          }
        : {})}
      {...(chosen?.kind === 'custom' ? { custom: chosen.render(value, change) } : {})}
      notices={notices}
      {...(testId !== undefined ? { testId } : {})}
    />
  )
}
