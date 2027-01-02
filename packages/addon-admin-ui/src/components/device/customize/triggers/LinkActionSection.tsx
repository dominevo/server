/**
 * The "Action" half of the link dialog: what the commanded device does. On a
 * "Controls" link the device is picked here first, with the same selector the
 * source half uses, and its actions follow the pick.
 */
import { type ActionTarget, type AutomationCommandStep, onForCeilingSeconds } from '@dominevo/types'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ActionEditor } from '../../../../pages/build/templates/TemplateActionPicker'
import { TurnOffField } from '../../../device-do-action/TurnOffField'
import type { SourceEndWords } from '../../../device-do-action/turn-off'
import type { AssignmentCandidate } from '../assignments/assignment-candidates'
import type { Known } from '../known'
import { SourceSelector } from '../source-selector/SourceSelector'
import type { LinkActionDraft } from './use-link-action'

export interface LinkActionSectionProps {
  readonly draft: LinkActionDraft
  /** The devices the link may command; null when the page's own device is the one. */
  readonly targets: Known<readonly AssignmentCandidate[]> | null
  /** How many other devices fire this same link: an edit here changes it for them too. */
  readonly otherSources: number
  /** An area of a camera limits the link, so it can be turned off when the area is empty. */
  readonly byArea: boolean
  /** Every source of the link is a two-state reading: how its end is said. Null: it has no end. */
  readonly bySource: SourceEndWords | null
  readonly busy: boolean
}

export function LinkActionSection({
  draft,
  targets,
  otherSources,
  byArea,
  bySource,
  busy,
}: LinkActionSectionProps): ReactNode {
  const { t } = useTranslation()
  const { target, action, hold, holdable } = draft
  const untilEmpty = byArea && draft.areaEmpty
  const untilEnd = !untilEmpty && bySource !== null && draft.sourceEnds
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
          // the link keeps its time in its own input: the row below
          ownTurnOff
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
        <TurnOffField
          value={
            hold === null
              ? undefined
              : {
                  seconds: hold,
                  ...(untilEmpty ? { whenAreaEmpty: true } : {}),
                  ...(untilEnd ? { whenSourceEnds: true } : {}),
                }
          }
          byArea={byArea}
          bySource={bySource}
          maxSeconds={draft.maxOnForSeconds}
          disabled={busy}
          testId="trigger-turn-off"
          onChange={(next) => {
            draft.pickHold(next === undefined ? null : onForCeilingSeconds(next))
            draft.pickAreaEmpty(next?.whenAreaEmpty === true)
            draft.pickSourceEnds(next?.whenSourceEnds === true)
          }}
        />
      )}
    </section>
  )
}
