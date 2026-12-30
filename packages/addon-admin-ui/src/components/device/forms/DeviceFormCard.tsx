/**
 * The form of a device (planning#1462): which of its parts the device is, or that its parts stay
 * separate. Picking one opens the hub's preview; nothing changes before that is confirmed. The card
 * also says what a change still waits for and what earlier changes left on the device.
 *
 * It is drawn only for a device that has forms. For a device that may have them, an answer that is
 * not there yet, or that failed, is said as that and never as "no forms".
 */
import {
  CONTAINER_FORM_KEY,
  DeviceFeature,
  type DeviceForm,
  type DeviceForms,
  type DeviceInfo,
  type SetDeviceFormResult,
} from '@dominevo/types'
import {
  Badge,
  Button,
  deviceIconGlyph,
  deviceTypeLabel,
  ErrorBox,
  SectionCard,
  Skeleton,
  useDeviceManagerGetDeviceForms,
  useUiText,
  ViewSwitch,
  type ViewSwitchOption,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, Shapes } from 'lucide-react'
import { type ReactElement, type ReactNode, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../../contexts/auth-context'
import { usePagePendingCount } from '../../settings/page-save'
import { DeviceFormDialog } from './DeviceFormDialog'
import {
  asSentence,
  canGiveBack,
  givingBackFixesChoice,
  isUnsettled,
  pickNotInForce,
  readRefusal,
  staysByRisk,
} from './device-form-model'
import { FormSection, RefusalBox, StayList } from './FormReferences'
import { type FormNames, useFormNames } from './form-names'
import { type AskCurrentInput, type AskFailure, useAskCurrent } from './use-ask-current'

/** How often a change the hub finishes by itself is read again. */
const UNSETTLED_REFETCH_MS = 10_000

export interface DeviceFormCardProps {
  readonly device: Pick<DeviceInfo, 'id' | 'addonId' | 'features'>
  readonly deviceName: string
}

export function DeviceFormCard({ device, deviceName }: DeviceFormCardProps): ReactElement | null {
  const { t } = useTranslation()
  const { user } = useAuth()
  const isAdmin = user?.isAdmin === true
  const forms = useDeviceManagerGetDeviceForms(
    { deviceId: device.id },
    {
      enabled: isAdmin,
      refetchInterval: (query) => (isUnsettled(query.state.data) ? UNSETTLED_REFETCH_MS : false),
    },
  )
  if (!isAdmin || forms.data === null) return null
  if (forms.data === undefined) {
    if (forms.status === 'error') {
      return (
        <FormCardFrame>
          <ErrorBox
            title={t('device.forms.unreadable')}
            message={forms.error?.message ?? ''}
            onRetry={() => void forms.refetch()}
          />
        </FormCardFrame>
      )
    }
    // Any other device has no forms to wait for: a placeholder there would only flash.
    if (!device.features.includes(DeviceFeature.Resyncable)) return null
    return (
      <FormCardFrame>
        <div role="status" className="space-y-2" data-testid="device-form-pending">
          <p className="text-caption text-foreground-subtle">{t('device.forms.loading')}</p>
          <Skeleton className="h-10 w-full" />
        </div>
      </FormCardFrame>
    )
  }
  return (
    <FormCardFrame>
      <FormCardBody
        device={device}
        deviceName={deviceName}
        forms={forms.data}
        readAt={forms.dataUpdatedAt}
      />
    </FormCardFrame>
  )
}

function FormCardFrame({ children }: { readonly children: ReactNode }): ReactElement {
  const { t } = useTranslation()
  return (
    <SectionCard
      headingId={useId()}
      title={t('device.forms.title')}
      icon={Shapes}
      testId="device-form-card"
    >
      <div className="space-y-4 px-4 py-3">{children}</div>
    </SectionCard>
  )
}

interface FormCardBodyProps extends DeviceFormCardProps {
  readonly forms: DeviceForms
  /** When `forms` was read. */
  readonly readAt: number
}

interface Answered {
  readonly result: SetDeviceFormResult
  readonly at: number
}

function FormCardBody({ device, deviceName, forms, readAt }: FormCardBodyProps): ReactElement {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const names = useFormNames(device.addonId)
  const unsaved = usePagePendingCount() > 0
  const [target, setTarget] = useState<DeviceForm | null>(null)
  const [answer, setAnswer] = useState<Answered | null>(null)

  const readAgain = (): void => {
    void queryClient.invalidateQueries({ queryKey: [['deviceManager']] })
  }
  const open = (key: string): void => {
    setAnswer(null)
    setTarget(forms.forms.find((form) => form.key === key) ?? null)
  }
  const answeredWith = (result: SetDeviceFormResult): void => {
    setAnswer({ result, at: Date.now() })
    readAgain()
  }
  // "Not finished yet" is true until forms read AFTER it say that nothing is under way.
  const finished =
    answer !== null &&
    answer.result.status === 'pending' &&
    readAt > answer.at &&
    !isUnsettled(forms)
  useEffect(() => {
    if (finished) setAnswer(null)
  }, [finished])
  const current: AskCurrentInput = {
    deviceId: device.id,
    currentKey: forms.current,
    onAnswer: answeredWith,
    onPreview: () => {
      open(forms.current)
      readAgain()
    },
    onUnanswered: readAgain,
  }
  const locked = !forms.changeable || unsaved
  const waitingPick = forms.changeable ? pickNotInForce(forms) : null

  return (
    <>
      <p className="text-caption leading-relaxed text-foreground-subtle">
        {t('device.forms.help')}
      </p>
      <FormChoice forms={forms} names={names} disabled={locked} onPick={open} />
      {!forms.changeable && (
        <ErrorBox
          variant="warning"
          title={t('device.forms.underWay')}
          message={forms.reason === null ? t('device.forms.noReason') : asSentence(forms.reason)}
        />
      )}
      {forms.changeable && unsaved && (
        <p className="text-caption text-warning">{t('device.forms.unsaved')}</p>
      )}
      <FormAnswer answer={answer?.result ?? null} forms={forms} names={names} />
      {waitingPick !== null && (
        <PickNotInForce
          name={nameOfKey(forms, waitingPick, names)}
          current={nameOfKey(forms, forms.current, names)}
          ask={current}
          disabled={locked}
          listed={forms.forms.some((form) => form.key === waitingPick)}
          onLook={() => open(waitingPick)}
        />
      )}
      <LeftBehind ask={current} forms={forms} names={names} disabled={locked} />
      {target !== null && (
        <DeviceFormDialog
          key={target.key}
          deviceId={device.id}
          deviceName={deviceName}
          target={target}
          names={names}
          onClose={() => setTarget(null)}
          onChanged={(result) => {
            setTarget(null)
            answeredWith(result)
          }}
          onReadAgain={readAgain}
        />
      )}
    </>
  )
}

function nameOfKey(forms: DeviceForms, key: string, names: FormNames): string {
  return names.formName(forms.forms.find((form) => form.key === key) ?? { key, label: key })
}

interface FormChoiceProps {
  readonly forms: DeviceForms
  readonly names: FormNames
  readonly disabled: boolean
  readonly onPick: (key: string) => void
}

function FormChoice({ forms, names, disabled, onPick }: FormChoiceProps): ReactElement {
  const { t } = useTranslation()
  const text = useUiText()
  const options = forms.forms.map((form): ViewSwitchOption<string> => {
    const container = form.key === CONTAINER_FORM_KEY
    const what = container ? t('device.forms.containerHint') : deviceTypeLabel(form.type, text)
    return {
      id: form.key,
      label: names.formName(form),
      icon: deviceIconGlyph(form.type),
      description: form.key === forms.automatic ? t('device.forms.automatic', { what }) : what,
      ...(form.key === forms.current
        ? { trailing: <Badge variant="info">{t('device.forms.now')}</Badge> }
        : {}),
    }
  })
  return (
    <ViewSwitch<string>
      appearance="cards"
      activation="manual"
      allowSingle
      ariaLabel={t('device.forms.title')}
      // Two columns only where they fill: an odd last card would leave a hole beside it.
      className={options.length % 2 === 0 ? 'grid sm:grid-cols-2' : undefined}
      testId="device-form-choice"
      value={forms.current}
      disabled={disabled}
      onChange={onPick}
      options={options}
    />
  )
}

interface FormAnswerProps {
  readonly answer: SetDeviceFormResult | null
  readonly forms: DeviceForms
  readonly names: FormNames
}

/** What the hub answered to the last thing asked from this card. */
function FormAnswer({ answer, forms, names }: FormAnswerProps): ReactElement | null {
  const { t } = useTranslation()
  if (answer === null) return null
  const reasons = answer.refusals.map(readRefusal)
  if (answer.status === 'refused') {
    return <RefusalBox title={t('device.forms.answer.refused')} refusals={reasons} names={names} />
  }
  if (answer.status === 'pending') {
    return (
      <ErrorBox
        variant="warning"
        title={t('device.forms.answer.pending')}
        message={
          <ul className="space-y-1">
            {reasons.map((reason) => (
              <li key={reason.detail}>{asSentence(reason.detail)}</li>
            ))}
          </ul>
        }
      />
    )
  }
  const name = nameOfKey(forms, answer.choice ?? forms.current, names)
  return (
    <p role="status" className="flex items-start gap-2 text-xs text-foreground">
      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
      {/* What stayed is not repeated here: the list of what is left behind names it. */}
      {t(reasons.length > 0 ? 'device.forms.answer.appliedLeft' : 'device.forms.answer.applied', {
        name,
      })}
    </p>
  )
}

interface PickNotInForceProps {
  readonly name: string
  readonly current: string
  readonly ask: AskCurrentInput
  readonly disabled: boolean
  /** The integration still lists the picked form. */
  readonly listed: boolean
  readonly onLook: () => void
}

/** The operator's pick is stored, but the device has not taken it. */
function PickNotInForce(props: PickNotInForceProps): ReactElement {
  const { t } = useTranslation()
  const { name, current, listed } = props
  const keep = useAskCurrent(props.ask)
  return (
    <div className="space-y-2" data-testid="device-form-pick-waits">
      <ErrorBox
        variant="warning"
        title={t('device.forms.pick.title', { name })}
        message={t(listed ? 'device.forms.pick.message' : 'device.forms.pick.unlisted', {
          name,
          current,
        })}
      />
      <div className="flex flex-wrap gap-2">
        {listed && (
          <Button variant="outline" disabled={props.disabled || keep.asking} onClick={props.onLook}>
            {t('device.forms.pick.look')}
          </Button>
        )}
        <Button variant="outline" disabled={props.disabled || keep.asking} onClick={keep.ask}>
          {keep.asking && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
          {t('device.forms.pick.keep', { current })}
        </Button>
      </div>
      <AskFailed failure={keep.failure} />
    </div>
  )
}

/** `check` changed nothing; after `change` nobody can say whether it was made. */
function AskFailed({ failure }: { readonly failure: AskFailure | null }): ReactElement | null {
  const { t } = useTranslation()
  if (failure === null) return null
  const title = failure.at === 'check' ? 'unread' : 'unanswered'
  return <ErrorBox title={t(`device.forms.dialog.${title}`)} message={failure.message} />
}

interface LeftBehindProps {
  readonly ask: AskCurrentInput
  readonly forms: DeviceForms
  readonly names: FormNames
  readonly disabled: boolean
}

/** What a form that was not taken still waits for, and what earlier changes left on the device. */
function LeftBehind(props: LeftBehindProps): ReactElement | null {
  const { t } = useTranslation()
  const { forms, names } = props
  const again = useAskCurrent(props.ask)
  if (forms.waiting === null && forms.left.length === 0) return null
  return (
    <div className="space-y-3">
      {forms.waiting !== null && (
        <ErrorBox
          variant="warning"
          title={t('device.forms.waiting')}
          message={<span data-testid="device-form-waiting">{asSentence(forms.waiting)}</span>}
        />
      )}
      {forms.left.length > 0 && (
        <FormSection
          title={t('device.forms.left.title', { count: forms.left.length })}
          hint={t('device.forms.left.hint')}
          testId="device-form-left"
        >
          <StayList stays={staysByRisk(forms.left)} names={names} />
        </FormSection>
      )}
      {canGiveBack(forms) && (
        <div className="space-y-1.5">
          {givingBackFixesChoice(forms) && (
            <p className="text-caption text-foreground-subtle">
              {t('device.forms.left.fixes', { name: nameOfKey(forms, forms.current, names) })}
            </p>
          )}
          <Button variant="outline" disabled={props.disabled || again.asking} onClick={again.ask}>
            {again.asking && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
            {t('device.forms.left.again')}
          </Button>
        </div>
      )}
      <AskFailed failure={again.failure} />
    </div>
  )
}
