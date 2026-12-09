/**
 * The "If…" of one action step (#472): the SAME condition tree an automation
 * is gated by (`WhenTree`), read when the step is reached, plus an optional
 * Else list that runs when the condition reads false. A state that cannot be
 * read runs neither side.
 */
import type { AutomationAction, AutomationWhen } from '@dominevo/types'
import { Switch, type DeviceListState } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScopeVariable } from '../flow/ArgField'
import { ActionList } from './ActionList'
import type { AutomationDevice } from './automation-data'
import { ConditionEditor, EMPTY_CONDITION } from './ConditionEditor'

/** A step that can carry an `if`: a wait or a cap step. */
export type GuardableStep = Extract<AutomationAction, { kind: 'wait' | 'command' }>
type ElseStep = NonNullable<GuardableStep['else']>[number]

function isElseStep(action: AutomationAction): action is ElseStep {
  return action.kind === 'wait' || action.kind === 'command'
}

export interface StepGuardProps {
  readonly step: GuardableStep
  readonly devices: readonly AutomationDevice[]
  readonly devicesState?: DeviceListState
  readonly variables?: readonly ScopeVariable[]
  readonly onChange: (next: GuardableStep) => void
}

export { guardProblem } from './ConditionEditor'

function withoutGuard(step: GuardableStep): GuardableStep {
  const { if: _if, else: _else, ...rest } = step
  return rest
}

export interface StepIfProps {
  /** The step's condition; absent when the step always runs. */
  readonly when: AutomationWhen | undefined
  readonly devices: readonly AutomationDevice[]
  /** What happens when the condition cannot be read, in one sentence. */
  readonly hint: string
  /** `undefined` switches the condition off. */
  readonly onChange: (next: AutomationWhen | undefined) => void
  /** Shown under the tree while the condition is on (the else part of a wait or cap step). */
  readonly children?: ReactNode
}

/** The "Only if…" switch and its condition tree, for any step that carries an `if`. */
export function StepIf({ when, devices, hint, onChange, children }: StepIfProps) {
  const { t } = useTranslation()
  return (
    <div className="space-y-2 border-t border-border-subtle pt-2">
      <Switch
        checked={when !== undefined}
        label={t('automation.stepGuard.if', 'Only if…')}
        aria-label={t('automation.stepGuard.if', 'Only if…')}
        onCheckedChange={(on) => onChange(on ? EMPTY_CONDITION : undefined)}
      />
      {when !== undefined && (
        <>
          <p className="text-xs text-foreground-subtle">{hint}</p>
          <ConditionEditor value={when} devices={devices} onChange={onChange} />
          {children}
        </>
      )}
    </div>
  )
}

export function StepGuard({ step, devices, devicesState, variables, onChange }: StepGuardProps) {
  const { t } = useTranslation()
  return (
    <StepIf
      when={step.if}
      devices={devices}
      hint={t(
        'automation.stepGuard.hint',
        'Checked when this step is reached. If a state cannot be read, the step and its else are both skipped.',
      )}
      onChange={(next) => onChange(next === undefined ? withoutGuard(step) : { ...step, if: next })}
    >
      <Switch
        checked={step.else !== undefined}
        label={t('automation.stepGuard.else', 'Otherwise, run…')}
        aria-label={t('automation.stepGuard.else', 'Otherwise, run…')}
        onCheckedChange={(on) => {
          if (on) onChange({ ...step, else: [] })
          else {
            const { else: _else, ...rest } = step
            onChange(rest)
          }
        }}
      />
      {step.else !== undefined && (
        <div className="border-l-2 border-border-subtle pl-3">
          <ActionList
            nested
            actions={step.else}
            devices={devices}
            {...(devicesState === undefined ? {} : { devicesState })}
            {...(variables === undefined ? {} : { variables })}
            allowedKinds={['command', 'wait']}
            onChange={(next) => onChange({ ...step, else: next.filter(isElseStep) })}
          />
        </div>
      )}
    </StepIf>
  )
}
