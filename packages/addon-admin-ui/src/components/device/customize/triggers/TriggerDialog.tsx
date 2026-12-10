/**
 * The one dialog "Triggered by" opens, to add a link and to edit one, in two sections.
 * Source: the device through the library's `OneItemPicker`, the conditions of that
 * source (its events and parts, a camera's classes, or what a camera hears) and when the link may run (the
 * automation editor's own condition tree). Action: what the device of the page does,
 * one of its own actions with its args, held on for a time only for `switch.on`. It owns
 * a local draft and hands the result to the section on Save; it writes nothing.
 */
import type {
  ActionTarget,
  AutomationCommandStep,
  AutomationWhen,
  TemplateActionValue,
} from '@dominevo/types'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Switch,
  OneItemPicker,
  InfoHint,
  ViewSwitch,
} from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActionEditor } from '../../../../pages/build/templates/TemplateActionPicker'
import {
  type AutomationDevice,
  useAutomationDevices,
} from '../../../../pages/build/automation/automation-data'
import {
  ConditionEditor,
  EMPTY_CONDITION,
  guardProblem,
  isEmptyCondition,
} from '../../../../pages/build/automation/ConditionEditor'
import { AudioMatchFields } from '../../../../pages/build/automation/AudioMatchFields'
import {
  type AudioMatch,
  audioMatchProblem,
  DEFAULT_AUDIO_MATCH,
} from '../../../../pages/build/automation/audio-match-model'
import type { AssignmentCandidate } from '../assignments/assignment-candidates'
import type { Known } from '../known'
import { useCandidateListing } from '../source-selector/use-candidate-listing'
import { OnForField } from './OnForField'
import { ClassFields, FiredFields } from './TriggerConditionFields'
import {
  canHold,
  DEFAULT_ON_FOR_SECONDS,
  type DetectionClass,
  defaultKindOf,
  dialogMissing,
  eventsNeed,
  FIRED_LIST_MAX,
  savedFired,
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
  /** The stored action of the page's device, and its hold; null: plain. */
  readonly action: TemplateActionValue
  readonly onForSeconds: number | null
}

/**
 * What Save hands back. `fired` and `classes` are set only when the operator
 * changed them: an untouched condition stays exactly as stored, whatever shape it has.
 */
export interface TriggerDialogResult extends TriggerConditions {
  readonly deviceId: number
  readonly kind: TriggerSourceKind
  readonly action: TemplateActionValue
  /** Held on for this long; null: not held. Only ever set on an action that can be held. */
  readonly onForSeconds: number | null
}

export interface TriggerDialogProps {
  readonly title: string
  /** The devices that may be the source; on an edit it includes the current one. */
  readonly candidates: Known<readonly AssignmentCandidate[]>
  /** Every kind of source the device is; empty while unanswered. */
  readonly kindsOf: (deviceId: number) => readonly TriggerSourceKind[]
  /** The device of the page, as the action picker's target list. */
  readonly targetDevices: readonly AutomationDevice[]
  /** The action a new link starts with for a source kind; null when the device offers none. */
  readonly defaultActionFor: (kind: TriggerSourceKind) => TemplateActionValue | null
  /** The most the device may be held on for. */
  readonly maxOnForSeconds: number
  /** Null: a new trigger. */
  readonly initial: TriggerDialogInitial | null
  readonly busy: boolean
  readonly onSave: (result: TriggerDialogResult) => void
  readonly onClose: () => void
}

const NO_PICK: FiredPick = { events: [], parts: [] }
/** The order the kinds are offered in. */
const KIND_ORDER: readonly TriggerSourceKind[] = ['emitter', 'motion', 'camera', 'audio']
const DEFAULT_CLASSES: readonly DetectionClass[] = ['person']

export function TriggerDialog({
  title,
  candidates,
  kindsOf,
  targetDevices,
  defaultActionFor,
  maxOnForSeconds,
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
  const [eventsTouched, setEventsTouched] = useState(false)
  const [kindPicked, setKindPicked] = useState<TriggerSourceKind | null>(null)
  const [classes, setClasses] = useState<readonly DetectionClass[] | null>(null)
  const [audio, setAudio] = useState<AudioMatch | null>(null)
  const [condition, setCondition] = useState<AutomationWhen>(initial?.condition ?? EMPTY_CONDITION)
  const [actionPicked, setActionPicked] = useState<TemplateActionValue | null | undefined>(
    undefined,
  )
  const [holdPicked, setHoldPicked] = useState<number | null | undefined>(undefined)
  const devices = useAutomationDevices()
  const [eventsDeclared, setEventsDeclared] = useState<readonly string[] | null>(null)
  const conditionBroken = guardProblem(condition) !== null
  const deviceId = picked[0] ?? null
  const listing = useCandidateListing(true, candidates, [], null)
  // The row's own source keeps its stored kind: the live lookup can be unanswered
  // (offline, removed, caps pending) and must not hide what is already stored.
  const ownRow = initial !== null && deviceId === initial.deviceId
  const kinds: readonly TriggerSourceKind[] =
    deviceId === null
      ? []
      : ownRow
        ? KIND_ORDER.filter((k) => k === initial.kind || kindsOf(deviceId).includes(k))
        : kindsOf(deviceId)
  const kind =
    kindPicked !== null && kinds.includes(kindPicked)
      ? kindPicked
      : ownRow
        ? initial.kind
        : defaultKindOf(kinds)
  // A condition the stored source cannot carry over to another kind starts with nothing picked.
  const sameKind = initial !== null && kind === initial.kind
  const firedShown = fired ?? (sameKind ? initial.pick : NO_PICK)
  const classesShown =
    classes ?? (sameKind && initial.classes.length > 0 ? initial.classes : DEFAULT_CLASSES)
  const audioShown =
    audio ??
    (sameKind && initial.filter.kind === 'audio' ? initial.filter.match : DEFAULT_AUDIO_MATCH)
  const audioEmpty = kind === 'audio' && audioMatchProblem(audioShown) !== null
  const replaces = sameKind && fired === null && replacesFilter(initial.filter)

  // The events are the dialog's own pick on a new link, another kind, or once an event
  // chip changed. Until then a stored link keeps its events exactly as stored: a link
  // without an event list stays without one, whatever else the dialog changes.
  const fresh = initial === null || !sameKind
  const explicit = fresh || eventsTouched
  const need = eventsNeed({ kind, explicit, pick: firedShown, chips: eventsDeclared })
  const eventsMissing = need === 'missing'
  const eventsLoading = need === 'loading'
  const eventsTooMany = need === 'tooMany'
  const firedSaved = savedFired({ fired, eventsTouched, chips: eventsDeclared })

  // The action starts from the stored one, or the device's default for this kind of source.
  const action =
    actionPicked !== undefined
      ? actionPicked
      : initial !== null
        ? initial.action
        : kind === null
          ? null
          : defaultActionFor(kind)
  const holdable = action !== null && canHold(action.actionId)
  const hold =
    holdPicked !== undefined
      ? holdPicked
      : initial !== null
        ? initial.onForSeconds
        : kind !== null && kind !== 'emitter'
          ? DEFAULT_ON_FOR_SECONDS
          : null
  const target: ActionTarget = {
    kind: 'devices',
    ids: targetDevices.map((d) => d.id),
  }
  const pickedStep: AutomationCommandStep | undefined =
    action === null ? undefined : { kind: 'command', target, ...action }
  const missing = dialogMissing({
    deviceId,
    kind,
    eventsMissing,
    eventsLoading,
    eventsTooMany,
    audioEmpty,
    action,
    conditionBroken,
  })

  const pick = (ids: readonly number[]): void => {
    setPicked(ids)
    setKindPicked(null)
    setEventsDeclared(null)
    setFired(null)
    setEventsTouched(false)
    setClasses(null)
    setAudio(null)
  }

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent width="xl" placement="sheet-on-mobile" scroll="body" aria-label={title}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid grid-cols-1 gap-4 p-2 sm:p-4 lg:grid-cols-2">
          <section
            className="flex min-w-0 flex-col gap-3"
            aria-labelledby="trigger-source-title"
            data-testid="trigger-source"
          >
            <h3 id="trigger-source-title" className="text-sm font-medium text-foreground">
              {t('customize.triggers.sourceSection')}
            </h3>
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
                {kind !== null && (
                  <ViewSwitch<TriggerSourceKind>
                    options={kinds.map((id) => ({
                      id,
                      label: t(
                        id === 'motion' && kinds.includes('camera')
                          ? 'customize.triggers.kind.cameraMotion'
                          : `customize.triggers.kind.${id}`,
                      ),
                    }))}
                    value={kind}
                    onChange={setKindPicked}
                    ariaLabel={t('customize.triggers.kindLabel')}
                    testId="trigger-kind"
                  />
                )}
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
                      onChange={(next, axis) => {
                        setFired(next)
                        if (axis === 'events') setEventsTouched(true)
                      }}
                      explicit={explicit}
                      onEventsDeclared={setEventsDeclared}
                    />
                    {eventsMissing && (
                      <p role="alert" className="text-xs text-danger">
                        {t('customize.triggers.eventsRequired')}
                      </p>
                    )}
                    {eventsTooMany && (
                      <p role="alert" className="text-xs text-danger">
                        {t('customize.triggers.eventsTooMany', { max: FIRED_LIST_MAX })}
                      </p>
                    )}
                  </>
                )}
                {kind === 'camera' && <ClassFields classes={classesShown} onChange={setClasses} />}
                {kind === 'audio' && (
                  <AudioMatchFields match={audioShown} disabled={busy} onChange={setAudio} />
                )}
                {kind === 'motion' && (
                  <p className="text-xs text-foreground-subtle">
                    {sameKind && initial.filter.kind === 'custom'
                      ? t('customize.triggers.stateKept')
                      : t('customize.triggers.motionDetected')}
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
          </section>
          <section
            className="flex min-w-0 flex-col gap-3"
            aria-labelledby="trigger-action-title"
            data-testid="trigger-action"
          >
            <h3 id="trigger-action-title" className="text-sm font-medium text-foreground">
              {t('customize.triggers.actionSection')}
            </h3>
            <p className="text-xs text-foreground-subtle">{t('customize.triggers.actionIntro')}</p>
            <ActionEditor
              target={target}
              value={pickedStep}
              devices={targetDevices}
              disabled={busy}
              testId="trigger-action-select"
              onChange={(next) => {
                if (next === undefined) {
                  setActionPicked(null)
                  return
                }
                const { actionId, args, argUnits } = next
                setActionPicked({
                  actionId,
                  ...(args === undefined ? {} : { args }),
                  ...(argUnits === undefined ? {} : { argUnits }),
                })
              }}
            />
            {holdable && (
              <label className="flex items-center gap-2 text-xs text-foreground-muted">
                <Switch
                  aria-label={t('customize.triggers.holdOff')}
                  checked={hold !== null}
                  disabled={busy}
                  data-testid="trigger-hold"
                  onCheckedChange={(next) => setHoldPicked(next ? DEFAULT_ON_FOR_SECONDS : null)}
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
                maxSeconds={maxOnForSeconds}
                onChange={setHoldPicked}
              />
            )}
          </section>
        </DialogBody>
        <DialogFooter>
          {missing.length > 0 && (
            <p className="mr-auto text-xs text-foreground-subtle" data-testid="trigger-missing">
              {missing.includes('eventsLoading')
                ? t('customize.triggers.eventsLoading')
                : t('customize.triggers.missing', {
                    what: missing.map((m) => t(`customize.triggers.missingWhat.${m}`)).join(', '),
                  })}
            </p>
          )}
          <Button variant="ghost" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            disabled={busy || missing.length > 0}
            onClick={() => {
              if (deviceId === null || kind === null || action === null) return
              onSave({
                deviceId,
                kind,
                fired: firedSaved,
                classes,
                audio,
                condition: isEmptyCondition(condition) ? undefined : condition,
                action,
                onForSeconds: holdable ? hold : null,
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
