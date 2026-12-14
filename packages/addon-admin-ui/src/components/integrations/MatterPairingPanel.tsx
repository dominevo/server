/**
 * The pairing-code tab of the Add device modal (D1011) for a Matter fabric: a device that is
 * already on the network, shared by another controller. The operator pastes the manual code or
 * the `MT:` payload. Progress is the broker's commissioning phase. The modal
 * owns the dialog; this is the body and footer of its tab.
 */
import { useEffect, useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  DialogBody,
  DialogFooter,
  ErrorBox,
  Input,
  Label,
  useBrokerGetState,
  useBrokerInstances,
  useBrokerPublish,
} from '@dominevo/ui-library'
import { Check, Loader2 } from 'lucide-react'

/** The broker kind this dialog commissions into (this dialog IS the Matter flow). */
const MATTER_BROKER_KIND = 'matter'

/**
 * The addon that owns the Matter `broker` provider. `broker` is a collection cap: a call without
 * an addon id goes to whichever broker addon the hub picks (mqtt-broker once answered a
 * commissioning with "not supported").
 */
const MATTER_BROKER_ADDON_ID = 'matter-broker'

/** The real steps of one add flow, in order; the node is adopted by the last working step. */
/** Part of the broker's message when the device kept its Dominevo fabric slot. */
const FABRIC_SLOT_MARKER = 'holds a Dominevo fabric slot'

const PHASES = [
  'discovering',
  'pase',
  'attestation',
  'network',
  'case',
  'interview',
  'adopting',
  'done',
] as const

type StepPhase = (typeof PHASES)[number]

const PHASE_DEFAULTS: Readonly<Record<StepPhase, string>> = {
  discovering: 'Looking for the device',
  pase: 'Opening a secure session',
  attestation: 'Checking the device is genuine',
  network: 'Joining the device to the network',
  case: 'Securing the connection',
  interview: 'Reading what the device can do',
  adopting: 'Adding it to Dominevo',
  done: 'Added',
}

type Phase = StepPhase | 'commissioning' | 'failed' | 'idle'

interface CommissionView {
  readonly phase: Phase
  readonly failure: string | null
  readonly message: string | null
}

interface FailureCopy {
  readonly key: string
  readonly defaultValue: string
}

interface MatterPairingPanelProps {
  /** The Matter fabric this integration is linked to; null when the link is not set. */
  readonly brokerId: string | null
  readonly onClose: () => void
}

function isCommissionView(value: unknown): value is CommissionView {
  if (typeof value !== 'object' || value === null) return false
  if (!('phase' in value) || typeof value.phase !== 'string') return false
  return true
}

function failureCopy(failure: string | null, message: string | null): FailureCopy {
  if (failure === 'code-expired' || message?.includes('matter-commission:code-expired')) {
    return {
      key: 'integrations.addMatter.failure.expired',
      defaultValue: 'The pairing code expired. Share the device again and paste the new code.',
    }
  }
  if (failure === 'device-not-found' || message?.includes('matter-commission:device-not-found')) {
    return {
      key: 'integrations.addMatter.failure.notFound',
      defaultValue: 'No Matter device with that code was found on the network.',
    }
  }
  if (failure === 'wrong-code' || message?.includes('matter-commission:wrong-code')) {
    return {
      key: 'integrations.addMatter.failure.wrongCode',
      defaultValue: 'The pairing code was rejected.',
    }
  }
  if (failure === 'invalid-code' || message?.includes('invalid pairing code')) {
    return {
      key: 'integrations.addMatter.failure.invalid',
      defaultValue: 'Enter an 11-digit or 21-digit manual code, or a code that starts with MT:.',
    }
  }
  if (failure === 'node-id-conflict') {
    return {
      key: 'integrations.addMatter.failure.nodeIdConflict',
      defaultValue:
        'The controller picked a node id that another paired device already uses. Nothing was changed on the device; try again.',
    }
  }
  if (failure === 'already-commissioned') {
    return {
      key: 'integrations.addMatter.failure.alreadyCommissioned',
      defaultValue:
        'This device is already commissioned to another fabric. Reset it or share it again from that controller.',
    }
  }
  if (failure === 'fabric-full') {
    return {
      key: 'integrations.addMatter.failure.fabricFull',
      defaultValue: 'The device cannot join another fabric: its fabric table is full.',
    }
  }
  if (failure === 'interview-timeout') {
    return {
      key: 'integrations.addMatter.failure.interviewTimeout',
      defaultValue: 'The device joined but did not report what it can do in time. Try again.',
    }
  }
  if (failure === 'unsupported-device') {
    return {
      key: 'integrations.addMatter.failure.unsupportedDevice',
      defaultValue:
        'This device exposes nothing Dominevo can control (a bridge or an unsupported device type), so it was not added.',
    }
  }
  if (failure === 'adoption-failed') {
    return {
      key: 'integrations.addMatter.failure.adoptionFailed',
      defaultValue: 'The device was commissioned but could not be added to Dominevo.',
    }
  }
  return {
    key: 'integrations.addMatter.failure.unknown',
    defaultValue: message ?? 'Commissioning failed.',
  }
}

export function MatterPairingPanel({ brokerId, onClose }: MatterPairingPanelProps): ReactElement {
  const { t } = useTranslation()
  // The fabric is the integration's own (its `brokerId`): never picked, never created here.
  const brokers = useBrokerInstances({ kind: MATTER_BROKER_KIND })
  const own = brokers.data?.find((b) => b.id === brokerId) ?? null
  const ownDown = own !== null && !own.usable
  const publish = useBrokerPublish()
  const [code, setCode] = useState('')
  const [view, setView] = useState<CommissionView>({
    phase: 'idle',
    failure: null,
    message: null,
  })
  const busy = view.phase !== 'idle' && view.phase !== 'failed' && view.phase !== 'done'
  const progress = useBrokerGetState(
    {
      addonId: MATTER_BROKER_ADDON_ID,
      brokerId: brokerId ?? '',
      key: 'commission',
    },
    { enabled: brokerId !== null && busy, refetchInterval: busy ? 400 : false },
  )

  useEffect(() => {
    if (!busy) return
    if (!isCommissionView(progress.data)) return
    if (progress.data.phase === 'idle') return
    setView({
      phase: progress.data.phase,
      failure: typeof progress.data.failure === 'string' ? progress.data.failure : null,
      message: typeof progress.data.message === 'string' ? progress.data.message : null,
    })
  }, [busy, progress.data])

  const submit = (): void => {
    if (brokerId === null) return
    setView({ phase: 'discovering', failure: null, message: null })
    publish.mutate(
      {
        addonId: MATTER_BROKER_ADDON_ID,
        brokerId,
        target: { action: 'commissionNode' },
        payload: { pairingCode: code.trim() },
      },
      {
        onSuccess: () => setView({ phase: 'done', failure: null, message: null }),
        onError: (err: unknown) => {
          const message = err instanceof Error ? err.message : 'Commissioning failed.'
          const failure = message.includes('matter-commission:')
            ? (message.split('matter-commission:')[1]?.split(':')[0] ?? 'unknown')
            : message.includes('invalid pairing code')
              ? 'invalid-code'
              : 'unknown'
          setView({ phase: 'failed', failure, message })
        },
      },
    )
  }

  const failedCopy = view.phase === 'failed' ? failureCopy(view.failure, view.message) : null
  const failure =
    failedCopy === null ? null : t(failedCopy.key, { defaultValue: failedCopy.defaultValue })
  // The broker words this in its failure message; the typed flag lives on the progress record.
  const fabricLeft =
    view.phase === 'failed' && (view.message?.includes(FABRIC_SLOT_MARKER) ?? false)
  const noBroker = brokerId === null

  return (
    <>
      <DialogBody className="space-y-4">
        <p className="text-xs text-foreground-subtle">
          {t('integrations.addMatter.help', {
            defaultValue: 'Paste the 11-digit pairing code or the MT: QR code.',
          })}
        </p>
        {noBroker && (
          <ErrorBox
            message={t('integrations.addMatter.noFabric', {
              defaultValue:
                'This integration is not linked to a Matter fabric. Edit it to link one.',
            })}
          />
        )}
        {own !== null && ownDown && (
          <ErrorBox
            message={t('integrations.addMatter.fabricDown', {
              defaultValue:
                'The Matter fabric is not running ({{state}}). It starts again with the Matter addon; try again in a moment.',
              state: own.stateLabel ?? own.state,
            })}
          />
        )}
        {!noBroker && (
          <div className="space-y-1.5">
            <Label htmlFor="matter-pairing-code">
              {t('integrations.addMatter.code', {
                defaultValue: 'Pairing code',
              })}
            </Label>
            <Input
              id="matter-pairing-code"
              value={code}
              autoComplete="off"
              spellCheck={false}
              placeholder="34970112332"
              disabled={busy || view.phase === 'done'}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
        )}
        {view.phase !== 'idle' && (
          <ol
            className="space-y-1"
            aria-label={t('integrations.addMatter.progress', {
              defaultValue: 'Commissioning progress',
            })}
          >
            {PHASES.map((phase, index) => {
              const current = view.phase === phase
              const at = view.phase === 'commissioning' ? 'pase' : view.phase
              const reached = at === 'idle' || at === 'failed' ? -1 : PHASES.indexOf(at)
              const passed = reached > index
              return (
                <li
                  key={phase}
                  className={`text-xs ${current ? 'text-foreground font-medium' : passed ? 'text-foreground-muted' : 'text-foreground-subtle'}`}
                >
                  {current && busy ? (
                    <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
                  ) : passed || current ? (
                    <Check className="mr-1 inline h-3 w-3 text-success" />
                  ) : null}
                  {t(`integrations.addMatter.phase.${phase}`, {
                    defaultValue: PHASE_DEFAULTS[phase],
                  })}
                </li>
              )
            })}
          </ol>
        )}
        {failure !== null && <ErrorBox message={failure} />}
        {fabricLeft && (
          <ErrorBox
            message={t('integrations.addMatter.failure.fabricLeft', {
              defaultValue:
                'The device still holds a Dominevo fabric slot. Factory-reset it or remove it from another controller before adding it again.',
            })}
          />
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" size="sm" onClick={onClose}>
          {t('common.close', { defaultValue: 'Close' })}
        </Button>
        {view.phase === 'done' ? null : (
          <Button
            size="sm"
            disabled={busy || noBroker || own === null || ownDown || code.trim().length === 0}
            onClick={submit}
          >
            {busy
              ? t('integrations.addMatter.working', {
                  defaultValue: 'Adding…',
                })
              : t('integrations.addMatter.submit', {
                  defaultValue: 'Add device',
                })}
          </Button>
        )}
      </DialogFooter>
    </>
  )
}
