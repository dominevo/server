/**
 * The one dialog "Triggered by" opens, to add a trigger and to edit one: the source
 * device through the library's `OneItemPicker`, then the conditions of that source (its
 * events and parts, or a camera's classes) and when the trigger may run (the
 * automation editor's own condition tree). It owns a local draft and hands
 * the result to the section on Save; it writes nothing.
 */
import type { AutomationWhen } from '@dominevo/types'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  OneItemPicker,
  InfoHint,
} from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutomationDevices } from '../../../../pages/build/automation/automation-data'
import {
  ConditionEditor,
  EMPTY_CONDITION,
  guardProblem,
  isEmptyCondition,
} from '../../../../pages/build/automation/ConditionEditor'
import type { AssignmentCandidate } from '../assignments/assignment-candidates'
import type { Known } from '../known'
import { useCandidateListing } from '../source-selector/use-candidate-listing'
import { ClassFields, FiredFields } from './TriggerConditionFields'
import {
  type DetectionClass,
  type FiredPick,
  replacesFilter,
  type TriggerConditions,
  type TriggerFilter,
  type TriggerSourceKind,
} from './linked-triggers-model'

/** What an edit starts from: the stored source and its conditions. */
export interface TriggerDialogInitial {
  readonly deviceId: number
  readonly kind: TriggerSourceKind
  readonly filter: TriggerFilter
  readonly pick: FiredPick
  readonly classes: readonly DetectionClass[]
  /** The stored condition tree, as the editor shows it; null: always active. */
  readonly condition: AutomationWhen | null
}

/**
 * What Save hands back. `fired` and `classes` are set only when the operator
 * changed them: an untouched condition stays exactly as stored, whatever shape it has.
 */
export interface TriggerDialogResult extends TriggerConditions {
  readonly deviceId: number
  readonly kind: TriggerSourceKind
}

export interface TriggerDialogProps {
  readonly title: string
  /** The devices that may be the source; on an edit it includes the current one. */
  readonly candidates: Known<readonly AssignmentCandidate[]>
  readonly kindOf: (deviceId: number) => TriggerSourceKind | null
  /** Null: a new trigger. */
  readonly initial: TriggerDialogInitial | null
  readonly busy: boolean
  readonly onSave: (result: TriggerDialogResult) => void
  readonly onClose: () => void
}

const NO_PICK: FiredPick = { events: [], parts: [] }
const DEFAULT_CLASSES: readonly DetectionClass[] = ['person']

export function TriggerDialog({
  title,
  candidates,
  kindOf,
  initial,
  busy,
  onSave,
  onClose,
}: TriggerDialogProps): ReactNode {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<readonly number[]>(
    initial === null ? [] : [initial.deviceId],
  )
  const [fired, setFired] = useState<FiredPick | null>(null)
  const [classes, setClasses] = useState<readonly DetectionClass[] | null>(null)
  const [condition, setCondition] = useState<AutomationWhen>(initial?.condition ?? EMPTY_CONDITION)
  const devices = useAutomationDevices()
  const [eventsDeclared, setEventsDeclared] = useState<number | null>(null)
  const conditionBroken = guardProblem(condition) !== null
  const deviceId = picked[0] ?? null
  const listing = useCandidateListing(true, candidates, [], null)
  // The row's own source keeps its stored kind: the live lookup can be unanswered
  // (offline, removed, caps pending) and must not hide what is already stored.
  const kind =
    deviceId === null
      ? null
      : initial !== null && deviceId === initial.deviceId
        ? initial.kind
        : kindOf(deviceId)
  // A condition the stored source cannot carry over to another kind starts from "any".
  const sameKind = initial !== null && kind === initial.kind
  const firedShown = fired ?? (sameKind ? initial.pick : NO_PICK)
  const classesShown =
    classes ?? (sameKind && initial.classes.length > 0 ? initial.classes : DEFAULT_CLASSES)
  const replaces = sameKind && fired === null && replacesFilter(initial.filter)

  // A new link names the events it fires on: with none picked it cannot be saved. A device
  // that declares no events at all has nothing to pick, so its link is on any.
  const noEventPicked =
    initial === null && kind === 'emitter' && firedShown.events.length === 0 && eventsDeclared !== 0
  const eventsMissing = noEventPicked && eventsDeclared !== null

  const pick = (ids: readonly number[]): void => {
    setPicked(ids)
    setFired(null)
    setClasses(null)
  }

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent width="lg" placement="sheet-on-mobile" scroll="body" aria-label={title}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 p-2 sm:p-4">
          <OneItemPicker<number>
            items={listing.items}
            listState={listing.listState}
            value={deviceId}
            onChange={(id) => pick(id === null ? [] : [id])}
            {...(listing.failedMessage !== undefined
              ? { failedMessage: listing.failedMessage }
              : {})}
            emptyMessage={t('customize.assign.none')}
            testId="customize-device-picker"
          />
          {deviceId !== null && (
            <div className="flex flex-col gap-3" data-testid="trigger-conditions">
              {kind === 'emitter' && (
                <>
                  {replaces && (
                    <p className="text-xs text-foreground-subtle">
                      {t('customize.triggers.replacesNote')}
                    </p>
                  )}
                  <FiredFields
                    key={deviceId}
                    deviceId={deviceId}
                    pick={firedShown}
                    onChange={setFired}
                    fresh={initial === null}
                    onEventsDeclared={setEventsDeclared}
                  />
                  {eventsMissing && (
                    <p role="alert" className="text-xs text-danger">
                      {t('customize.triggers.eventsRequired')}
                    </p>
                  )}
                </>
              )}
              {kind === 'camera' && <ClassFields classes={classesShown} onChange={setClasses} />}
              {kind === 'motion' && (
                <p className="text-xs text-foreground-subtle">
                  {t('customize.triggers.motionDetected')}
                </p>
              )}
              <p className="text-xs font-medium text-foreground">
                {t('customize.triggers.conditionLabel')}
              </p>
              <fieldset disabled={busy} className="contents" data-testid="trigger-condition">
                <ConditionEditor value={condition} devices={devices} onChange={setCondition} />
              </fieldset>
              <div className="flex justify-end">
                <InfoHint align="end">{t('customize.triggers.windowShared')}</InfoHint>
              </div>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            disabled={
              busy || deviceId === null || kind === null || noEventPicked || conditionBroken
            }
            onClick={() => {
              if (deviceId === null || kind === null) return
              onSave({
                deviceId,
                kind,
                fired,
                classes,
                condition: isEmptyCondition(condition) ? undefined : condition,
              })
            }}
          >
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
