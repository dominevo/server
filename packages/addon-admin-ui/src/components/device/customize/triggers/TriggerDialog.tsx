/**
 * The one dialog a link opens from either end, to add it and to edit it, in two sections.
 * Source: the device through `SourceSelector kind="device"`, the conditions of that
 * source (its events and parts, a camera's classes, or what a camera hears) and when the link may run (the
 * automation editor's own condition tree). Action: what the commanded device does,
 * one of its own actions with its args, turned off again only after a turn-on action. The page's
 * device is fixed on its own side: commanded under "Triggered by", the source under
 * "Controls" (D1251). It owns a local draft and hands the result to the section on Save; it
 * writes nothing.
 */
import type {
  AutomationWhen,
  DeviceInfo,
  TemplateActionValue,
  TemplateInstance,
} from '@dominevo/types'
import {
  Button,
  DeviceName,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InfoHint,
  ViewSwitch,
} from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AudioMatchFields } from '../../../../pages/build/automation/AudioMatchFields'
import {
  type AudioMatch,
  audioMatchProblem,
  DEFAULT_AUDIO_MATCH,
} from '../../../../pages/build/automation/audio-match-model'
import { useAutomationDevices } from '../../../../pages/build/automation/automation-data'
import {
  ConditionEditor,
  EMPTY_CONDITION,
  guardProblem,
  isEmptyCondition,
} from '../../../../pages/build/automation/ConditionEditor'
import type { AssignmentCandidate } from '../assignments/assignment-candidates'
import type { Known } from '../known'
import { SourceSelector } from '../source-selector/SourceSelector'
import { AreaFields } from './AreaFields'
import { LinkActionSection } from './LinkActionSection'
import type { LinkArea } from './link-areas'
import type { LinkSide } from './link-sides'
import {
  type DetectionClass,
  defaultKindOf,
  dialogMissing,
  dialogSourceEnd,
  eventsNeed,
  FIRED_LIST_MAX,
  type FiredPick,
  replacesFilter,
  savedFired,
  type TriggerConditions,
  type TriggerFilter,
  type TriggerSourceKind,
} from './linked-triggers-model'
import { StateFields } from './StateFields'
import type { StateOrigin } from './state-origin-model'
import { ClassFields, FiredFields } from './TriggerConditionFields'
import { type LinkTargetDevice, useLinkAction } from './use-link-action'

export type { LinkTargetDevice } from './use-link-action'

/** What an edit starts from: the stored source and its conditions. */
export interface TriggerDialogInitial {
  /** The automation the edited row belongs to. */
  readonly instance: TemplateInstance
  readonly deviceId: number
  /** The device the stored link commands. */
  readonly targetDeviceId: number
  /** The other devices that fire the same link: they share its action and condition. */
  readonly otherSources: number
  readonly kind: TriggerSourceKind
  readonly filter: TriggerFilter
  readonly pick: FiredPick
  readonly classes: readonly DetectionClass[]
  /** The areas the stored camera source is limited to; null: the whole picture. */
  readonly area: LinkArea | null
  /** The stored condition tree, as the editor shows it; null: always active. */
  readonly condition: AutomationWhen | null
  /** The stored action of the commanded device, and its hold; null: plain. */
  readonly action: TemplateActionValue
  readonly onForSeconds: number | null
  readonly onForAreaEmpty: boolean
  readonly onForSourceEnds: boolean
}

/**
 * What Save hands back. `fired` and `classes` are set only when the operator
 * changed them: an untouched condition stays exactly as stored, whatever shape it has.
 */
export interface TriggerDialogResult extends TriggerConditions {
  readonly deviceId: number
  readonly targetDeviceId: number
  readonly kind: TriggerSourceKind
  readonly action: TemplateActionValue
  /** Turned off after this long; null: never. Only ever set on a turn-on action. */
  readonly onForSeconds: number | null
  /** The time counts from when the area is empty. */
  readonly onForAreaEmpty: boolean
  /** The time counts from when the source ends. */
  readonly onForSourceEnds: boolean
}

/** What a link does together with the links that exist already. */
export type LinkTogether =
  | { readonly kind: 'apart' }
  /** The two devices start each other; the engine pauses the link if they start to swing. */
  | { readonly kind: 'follow'; readonly unknownResult: boolean }
  /** These devices would switch each other for ever: such a link is not saved. */
  | { readonly kind: 'endless'; readonly names: readonly string[] }
  /** Whether it closes a circle is not known: the other links are not read, or could not be. Not saved. */
  | { readonly kind: 'unchecked'; readonly failed: boolean }
const APART: LinkTogether = { kind: 'apart' }

export interface TriggerDialogProps {
  readonly title: string
  /** Which end of the link the page's device is. */
  readonly side: LinkSide
  readonly device: DeviceInfo
  /** The devices that may be at the other end; on an edit it includes the current one. */
  readonly candidates: Known<readonly AssignmentCandidate[]>
  /** Every kind of source the device is; empty while unanswered. */
  readonly kindsOf: (deviceId: number) => readonly TriggerSourceKind[]
  /** The commanded device; null while the fleet has not answered with it. */
  readonly targetOf: (deviceId: number) => LinkTargetDevice | null
  /** What the link as it stands in the dialog does together with the other links. */
  readonly togetherOf: (
    result: TriggerDialogResult,
    opened: TemplateInstance | null,
  ) => LinkTogether
  /** Read the other links again, after they could not be. */
  readonly onReadLinksAgain: () => void
  /** Null: a new trigger. */
  readonly initial: TriggerDialogInitial | null
  readonly busy: boolean
  /** `opened`: the automation as it was when the dialog opened, which the edit applies to; null: a new link. */
  readonly onSave: (result: TriggerDialogResult, opened: TemplateInstance | null) => void
  readonly onClose: () => void
}

const WHOLE_PICTURE: LinkArea = { zones: [], shared: false }
const NO_PICK: FiredPick = { events: [], parts: [] }
/** The order the kinds are offered in. */
const KIND_ORDER: readonly TriggerSourceKind[] = ['emitter', 'motion', 'camera', 'audio', 'state']
const DEFAULT_CLASSES: readonly DetectionClass[] = ['person']

export function TriggerDialog({
  title,
  side,
  device,
  candidates,
  kindsOf,
  targetOf,
  togetherOf,
  onReadLinksAgain,
  initial,
  busy,
  onSave,
  onClose,
}: TriggerDialogProps): ReactNode {
  const { t } = useTranslation()
  // Held from the first render: a refetch under the open dialog must not give the edit a newer stamp.
  const [opened] = useState<TemplateInstance | null>(initial?.instance ?? null)
  const [picked, setPicked] = useState<readonly number[]>(
    initial !== null ? [initial.deviceId] : side === 'source' ? [device.id] : [],
  )
  const [fired, setFired] = useState<FiredPick | null>(null)
  const [eventsTouched, setEventsTouched] = useState(false)
  const [kindPicked, setKindPicked] = useState<TriggerSourceKind | null>(null)
  const [classes, setClasses] = useState<readonly DetectionClass[] | null>(null)
  const [zones, setZones] = useState<readonly string[] | null>(null)
  const [audio, setAudio] = useState<AudioMatch | null>(null)
  const [origin, setOrigin] = useState<StateOrigin | null>(null)
  const [condition, setCondition] = useState<AutomationWhen>(initial?.condition ?? EMPTY_CONDITION)
  const devices = useAutomationDevices()
  const [eventsDeclared, setEventsDeclared] = useState<readonly string[] | null>(null)
  const conditionBroken = guardProblem(condition) !== null
  const deviceId = picked[0] ?? null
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
  // An area belongs to its camera: another one starts on the whole picture.
  const storedArea = (ownRow && sameKind ? initial.area : null) ?? WHOLE_PICTURE
  const areaShown: LinkArea = zones === null ? storedArea : { zones, shared: false }
  const audioShown =
    audio ??
    (sameKind && initial.filter.kind === 'audio' ? initial.filter.match : DEFAULT_AUDIO_MATCH)
  const audioEmpty = kind === 'audio' && audioMatchProblem(audioShown) !== null
  // A reading belongs to its device: another one starts with none picked.
  const storedOrigin =
    ownRow && sameKind && initial.filter.kind === 'state' ? initial.filter.origin : null
  const originShown = origin ?? storedOrigin
  // A stored state this release has no words for is kept until a reading is picked.
  const stateKept = ownRow && sameKind && initial.filter.kind === 'custom' && origin === null
  const stateMissing = kind === 'state' && originShown === null && !stateKept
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

  const link = useLinkAction({
    fixedTargetId: side === 'target' ? device.id : null,
    stored: initial,
    targetOf,
    kind,
  })
  const { targetId, action } = link
  const byArea = kind === 'camera' && areaShown.zones.length > 0
  const bySource = dialogSourceEnd(
    opened,
    initial?.deviceId ?? null,
    deviceId,
    kind,
    originShown,
    stateKept,
  )
  const missing = dialogMissing({
    deviceId,
    kind,
    eventsMissing,
    eventsLoading,
    eventsTooMany,
    audioEmpty,
    stateMissing,
    targetMissing: targetId === null,
    action,
    conditionBroken,
  })

  const result: TriggerDialogResult | null =
    deviceId === null || targetId === null || kind === null || action === null
      ? null
      : {
          deviceId,
          targetDeviceId: targetId,
          kind,
          fired: firedSaved,
          classes,
          zones: kind === 'camera' ? zones : null,
          audio,
          state: kind === 'state' ? originShown : null,
          condition: isEmptyCondition(condition) ? undefined : condition,
          action,
          onForSeconds: link.holdable ? link.hold : null,
          onForAreaEmpty: link.areaEmpty,
          onForSourceEnds: bySource !== null && link.sourceEnds,
        }
  // Whatever the kind of this row: a shared link can start from a state in another one.
  const together = result === null || missing.length > 0 ? APART : togetherOf(result, opened)

  const pick = (ids: readonly number[]): void => {
    setPicked(ids)
    setKindPicked(null)
    setEventsDeclared(null)
    setFired(null)
    setEventsTouched(false)
    setClasses(null)
    setZones(null)
    setAudio(null)
    setOrigin(null)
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
            {side === 'source' ? (
              <DeviceName
                device={device}
                form="full"
                className="text-sm text-foreground"
                testId="control-own-source"
              />
            ) : (
              <SourceSelector
                kind="device"
                enabled
                candidates={candidates}
                value={deviceId}
                onChange={(id) => pick(id === null ? [] : [id])}
              />
            )}
            {deviceId !== null && (
              <div className="flex flex-col gap-3" data-testid="trigger-conditions">
                {kind !== null && (
                  <ViewSwitch<TriggerSourceKind>
                    options={kinds.map((id) => ({
                      id,
                      label: t(
                        id === 'motion' && (kinds.includes('camera') || kinds.includes('state'))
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
                {kind === 'camera' && (
                  <>
                    <ClassFields classes={classesShown} onChange={setClasses} />
                    <AreaFields
                      key={deviceId}
                      deviceId={deviceId}
                      area={areaShown}
                      onChange={setZones}
                    />
                  </>
                )}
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
                {kind === 'state' && (
                  <>
                    {stateKept && (
                      <p className="text-xs text-foreground-subtle">
                        {t('customize.triggers.stateKept')}
                      </p>
                    )}
                    <StateFields
                      key={deviceId}
                      deviceId={deviceId}
                      device={
                        targetOf(deviceId) ?? { name: `#${deviceId}`, type: null, role: null }
                      }
                      value={originShown}
                      onChange={setOrigin}
                    />
                  </>
                )}
                {together.kind === 'follow' && (
                  <p className="text-xs text-foreground-subtle" data-testid="trigger-follow">
                    {t(
                      `customize.triggers.${together.unknownResult ? 'unknownEachOther' : 'followEachOther'}`,
                    )}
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
          <LinkActionSection
            draft={link}
            targets={side === 'source' ? candidates : null}
            otherSources={initial?.otherSources ?? 0}
            byArea={byArea}
            bySource={bySource}
            busy={busy}
          />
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
          {together.kind === 'endless' && (
            <p role="alert" className="mr-auto text-xs text-danger" data-testid="trigger-endless">
              {t('customize.triggers.endlessLoop', { names: together.names.join(', ') })}
            </p>
          )}
          {together.kind === 'unchecked' && (
            <div className="mr-auto flex min-w-0 flex-col items-start gap-2">
              <p
                role={together.failed ? 'alert' : 'status'}
                className={`text-xs ${together.failed ? 'text-danger' : 'text-foreground-subtle'}`}
                data-testid="trigger-unchecked"
              >
                {t(`customize.triggers.circle${together.failed ? 'Failed' : 'Pending'}`)}
              </p>
              {together.failed && (
                <Button variant="outline" size="xs" type="button" onClick={onReadLinksAgain}>
                  {t('customize.triggers.tryAgain')}
                </Button>
              )}
            </div>
          )}
          <Button variant="ghost" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            disabled={
              busy ||
              missing.length > 0 ||
              together.kind === 'endless' ||
              together.kind === 'unchecked'
            }
            onClick={() => {
              if (result !== null) onSave(result, opened)
            }}
          >
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
