/**
 * The "Action" half of the link dialog: what the commanded device does. On a
 * "Controls" link the device is picked here first, with the same selector the
 * source half uses, and its actions follow the pick.
 */
import {
  type ActionTarget,
  AREA_UNREAD_LIMIT_MS,
  type AutomationCommandStep,
} from '@dominevo/types'
import { InfoHint, Switch } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ActionEditor } from '../../../../pages/build/templates/TemplateActionPicker'
import { formatSeconds } from '../../../../pages/system/notification-digest.helpers'
import type { AssignmentCandidate } from '../assignments/assignment-candidates'
import type { Known } from '../known'
import { SourceSelector } from '../source-selector/SourceSelector'
import { DEFAULT_ON_FOR_SECONDS } from './linked-triggers-model'
import { OnForField } from './OnForField'
import type { LinkActionDraft } from './use-link-action'

export interface LinkActionSectionProps {
  readonly draft: LinkActionDraft
  /** The devices the link may command; null when the page's own device is the one. */
  readonly targets: Known<readonly AssignmentCandidate[]> | null
  /** How many other devices fire this same link: an edit here changes it for them too. */
  readonly otherSources: number
  /** An area of a camera limits the link, so its time can count from when the area is empty. */
  readonly byArea: boolean
  readonly busy: boolean
}

export function LinkActionSection({
  draft,
  targets,
  otherSources,
  byArea,
  busy,
}: LinkActionSectionProps): ReactNode {
  const { t } = useTranslation()
  const { target, action, hold, holdable } = draft
  const commandTarget: ActionTarget = {
    kind: 'devices',
    ids: target === null ? [] : [target.id],
  }
  const step: AutomationCommandStep | undefined =
    action === null ? undefined : { kind: 'command', target: commandTarget, ...action }
  return (
    <section
      className="flex min-w-0 flex-col gap-3"
      aria-labelledby="trigger-action-title"
      data-testid="trigger-action"
    >
      <h3 id="trigger-action-title" className="text-sm font-medium text-foreground">
        {t('customize.triggers.actionSection')}
      </h3>
      <p className="text-xs text-foreground-subtle">
        {t(targets === null ? 'customize.triggers.actionIntro' : 'customize.controls.actionIntro')}
      </p>
      {targets !== null && otherSources > 0 && (
        <p role="note" className="text-xs text-warning" data-testid="control-shared-note">
          {t('customize.controls.sharedNote', { count: otherSources })}
        </p>
      )}
      {targets !== null && (
        <SourceSelector
          kind="device"
          enabled
          candidates={targets}
          value={draft.targetId}
          onChange={draft.pickTarget}
        />
      )}
      {target !== null && (
        <ActionEditor
          key={target.id}
          target={commandTarget}
          value={step}
          devices={[target]}
          disabled={busy}
          testId="trigger-action-select"
          onChange={(next) => {
            if (next === undefined) {
              draft.pickAction(null)
              return
            }
            const { actionId, args, argUnits } = next
            draft.pickAction({
              actionId,
              ...(args === undefined ? {} : { args }),
              ...(argUnits === undefined ? {} : { argUnits }),
            })
          }}
        />
      )}
      {holdable && (
        <label className="flex items-center gap-2 text-xs text-foreground-muted">
          <Switch
            aria-label={t('customize.triggers.holdOff')}
            checked={hold !== null}
            disabled={busy}
            data-testid="trigger-hold"
            onCheckedChange={(next) => draft.pickHold(next ? DEFAULT_ON_FOR_SECONDS : null)}
          />
          {t('customize.triggers.holdOff')}
        </label>
      )}
      {holdable && hold !== null && (
        <OnForField
          seconds={hold}
          label={t('customize.triggers.holdOff')}
          hint={t('customize.triggers.onForHint')}
          disabled={busy}
          testId="trigger-on-for"
          maxSeconds={draft.maxOnForSeconds}
          onChange={draft.pickHold}
        />
      )}
      {holdable && hold !== null && byArea && (
        <span className="flex items-center gap-1">
          <label className="flex items-center gap-2 text-xs text-foreground-muted">
            <Switch
              aria-label={t('customize.triggers.areaEmpty')}
              checked={draft.areaEmpty}
              disabled={busy}
              data-testid="trigger-area-empty"
              onCheckedChange={draft.pickAreaEmpty}
            />
            {t('customize.triggers.areaEmpty')}
          </label>
          <InfoHint side="top">
            {t('customize.triggers.areaEmptyHint', {
              max: formatSeconds(draft.maxOnForSeconds),
              unread: formatSeconds(AREA_UNREAD_LIMIT_MS / 1000),
            })}
          </InfoHint>
        </span>
      )}
    </section>
  )
}
