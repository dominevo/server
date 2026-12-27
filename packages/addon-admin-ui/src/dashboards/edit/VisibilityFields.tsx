/** When a widget is shown: on which screens, to whom, and under which condition. All must be true. */
import {
  type DashboardBreakpoint,
  type DashboardWidget,
  WIDGET_CONDITION_KINDS,
  widgetConditionProblem,
} from '@dominevo/types/client'
import { Checkbox, ErrorBox, FormField, ScopeSelector, Switch } from '@dominevo/ui-library'
import { CircleHelp, EyeOff, type LucideIcon } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutomationDevices } from '../../pages/build/automation/automation-data'
import { ConditionEditor, EMPTY_CONDITION } from '../../pages/build/automation/ConditionEditor'
import {
  type ConditionLimits,
  ConditionLimitsContext,
} from '../../pages/build/automation/condition-limits'
import { usePeople } from '../data/use-people'
import { useVerdicts } from '../data/use-verdicts'
import { hiddenBecause } from '../model/visibility'
import { useWhyHidden } from './use-why-hidden'
import { useWhyUnknown } from './use-why-unknown'
import {
  type Audience,
  isUnfinished,
  SCREENS,
  showsToNobody,
  type VisibilityDraft,
  withScreen,
  withVisibility,
} from './visibility-draft'

const LIMITS: ConditionLimits = { kinds: WIDGET_CONDITION_KINDS, holds: false }
const AUDIENCES: readonly Audience[] = ['all', 'only', 'except']

/** Who edits, and where: what a rule is judged for. */
export interface Editing {
  readonly callerId: string
  readonly dashboardId: string
  readonly isAdmin: boolean
  /** The size being edited. */
  readonly breakpoint: DashboardBreakpoint
}

export interface VisibilityFieldsProps {
  readonly widget: DashboardWidget
  readonly draft: VisibilityDraft
  readonly onChange: (draft: VisibilityDraft) => void
  readonly editing: Editing
}

type PartProps = Pick<VisibilityFieldsProps, 'draft' | 'onChange'>

/** What an empty list does is set, and said, with the list itself. */
const neverEmpty = (): boolean => false

interface NoticeProps {
  readonly icon: LucideIcon
  readonly text: string
}

const Notice = ({ icon: Icon, text }: NoticeProps): ReactNode => (
  <p
    role="status"
    className="flex items-center gap-2 rounded-lg bg-surface-hover px-3 py-2 text-sm text-foreground"
  >
    <Icon className="size-4 shrink-0 text-foreground-muted" aria-hidden />
    <span>{text}</span>
  </p>
)

/** The rule as it stands here, judged now: nothing needs to be saved to see what it does. */
function RuleNow({ widget, draft, editing }: Omit<VisibilityFieldsProps, 'onChange'>) {
  const { t } = useTranslation()
  const { callerId, breakpoint } = editing
  const asked = useMemo(
    () => ({ ...widget, visible: withVisibility(widget.visible, draft) }),
    [widget, draft],
  )
  const when = isUnfinished(draft) ? undefined : asked.visible?.when
  const conditions = useMemo(
    () => (when === undefined ? [] : [{ widgetId: widget.id, when }]),
    [when, widget.id],
  )
  const verdictOf = useVerdicts(callerId, conditions)
  const namesPeople = draft.audience !== 'all'
  const whyHidden = useWhyHidden({ ...editing, namesPeople, screen: breakpoint })
  const whyUnknown = useWhyUnknown()
  const because = hiddenBecause(asked, { breakpoint, callerId, verdictOf, isEmpty: neverEmpty })
  if (showsToNobody(draft)) return null
  if (because !== null) {
    return (
      <Notice
        icon={EyeOff}
        text={t('dashboards.edit.visibility.now', { why: whyHidden(asked, because) })}
      />
    )
  }
  if (when === undefined || verdictOf(widget.id) !== 'unknown') return null
  return (
    <Notice
      icon={CircleHelp}
      text={t('dashboards.edit.visibility.notKnown', { why: whyUnknown(when) })}
    />
  )
}

function ScreenFields({ draft, onChange }: PartProps): ReactNode {
  const { t } = useTranslation()
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="pb-2 text-sm font-medium text-foreground">
        {t('dashboards.edit.visibility.screens')}
      </legend>
      <div className="flex flex-wrap gap-4">
        {SCREENS.map((id) => {
          const on = draft.screens.includes(id)
          return (
            <label key={id} className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox
                checked={on}
                // On no screen at all it would be a widget nobody can find again.
                disabled={on && draft.screens.length === 1}
                onChange={(event) => onChange(withScreen(draft, id, event.target.checked))}
              />
              {t(`dashboards.edit.size.${id}`)}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

function PeopleFields({ draft, onChange, editing }: Omit<VisibilityFieldsProps, 'widget'>) {
  const { t } = useTranslation()
  const { state, people } = usePeople({ ...editing, enabled: draft.audience !== 'all' })
  const label = t('dashboards.edit.visibility.people')
  return (
    <FormField label={label}>
      <ScopeSelector<string, Audience>
        ariaLabel={label}
        options={AUDIENCES.map((id) => ({ id, label: t(`dashboards.edit.visibility.to.${id}`) }))}
        active={draft.audience}
        onActiveChange={(audience) => onChange({ ...draft, audience })}
        allNote={t('dashboards.edit.visibility.toAllNote')}
        {...(draft.audience !== 'all' && {
          list: {
            items: people,
            listState: state,
            noun: 'person' as const,
            searchOnly: true,
            value: draft.userIds,
            onChange: (userIds: string[]) => onChange({ ...draft, userIds }),
            searchPlaceholder: t('dashboards.edit.visibility.findPerson'),
          },
        })}
        notices={
          showsToNobody(draft) && (
            <ErrorBox variant="warning" message={t('dashboards.edit.visibility.nobody')} />
          )
        }
      />
    </FormField>
  )
}

function ConditionFields({ draft, onChange }: PartProps): ReactNode {
  const { t } = useTranslation()
  const devices = useAutomationDevices()
  const { when } = draft
  const label = t('dashboards.edit.visibility.onlyIf')
  return (
    <div className="flex flex-col gap-2">
      <Switch
        checked={when !== undefined}
        label={label}
        aria-label={label}
        onCheckedChange={(on) => onChange({ ...draft, when: on ? EMPTY_CONDITION : undefined })}
      />
      {when !== undefined && (
        <>
          <p className="text-xs text-foreground-muted">{t('dashboards.edit.visibility.unread')}</p>
          <ConditionLimitsContext.Provider value={LIMITS}>
            <ConditionEditor
              value={when}
              devices={devices}
              onChange={(next) => onChange({ ...draft, when: next })}
            />
          </ConditionLimitsContext.Provider>
        </>
      )}
    </div>
  )
}

/** The hub lists the values of a device to admins alone, and a newer hub may know other conditions. */
const canChangeCondition = ({ visible }: DashboardWidget, isAdmin: boolean): boolean =>
  isAdmin && (visible?.when === undefined || widgetConditionProblem(visible.when) === null)

export function VisibilityFields(props: VisibilityFieldsProps): ReactNode {
  const { widget, draft, onChange, editing } = props
  const { t } = useTranslation()
  return (
    <>
      <p className="text-xs text-foreground-muted">{t('dashboards.edit.visibility.intro')}</p>
      <RuleNow widget={widget} draft={draft} editing={editing} />
      <ScreenFields draft={draft} onChange={onChange} />
      <PeopleFields draft={draft} onChange={onChange} editing={editing} />
      {canChangeCondition(widget, editing.isAdmin) ? (
        <ConditionFields draft={draft} onChange={onChange} />
      ) : (
        draft.when !== undefined && (
          <p className="text-xs text-foreground-muted">
            {t(
              editing.isAdmin
                ? 'dashboards.edit.visibility.newerCondition'
                : 'dashboards.edit.visibility.adminCondition',
            )}
          </p>
        )
      )}
    </>
  )
}
