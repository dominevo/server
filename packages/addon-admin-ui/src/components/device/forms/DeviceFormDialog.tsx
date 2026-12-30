/**
 * The preview of a change of form, and its confirmation. The hub judges first (`dryRun`) and nothing
 * changes until the operator confirms exactly that answer: its stamp travels with the confirm. When
 * the device changed in between, the hub answers with the plan as it is now, shown as a new preview.
 */
import type { DeviceForm, SetDeviceFormResult } from '@dominevo/types'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  Skeleton,
  useDeviceManagerSetDeviceForm,
} from '@dominevo/ui-library'
import { Loader2 } from 'lucide-react'
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { changeView, type FormPreview, previewOf } from './device-form-model'
import { FormChangeDetails } from './FormChangeDetails'
import { RefusalBox } from './FormReferences'
import type { FormNames } from './form-names'

type Phase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'preview'; readonly preview: FormPreview }
  /** The preview itself could not be made. */
  | { readonly kind: 'unread'; readonly message: string }
  /** The confirm got no answer: whether the change was made is not known. */
  | { readonly kind: 'unanswered'; readonly message: string }

export interface DeviceFormDialogProps {
  readonly deviceId: number
  readonly deviceName: string
  readonly target: DeviceForm
  readonly names: FormNames
  readonly onClose: () => void
  /** The hub took the change: `applied`, or `pending` while a step still waits. */
  readonly onChanged: (result: SetDeviceFormResult) => void
  /** The hub refused, or did not answer the confirm: what is on the page may be old. */
  readonly onReadAgain: () => void
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export function DeviceFormDialog({
  deviceId,
  deviceName,
  target,
  names,
  onClose,
  onChanged,
  onReadAgain,
}: DeviceFormDialogProps): ReactElement {
  const { t } = useTranslation()
  const { mutateAsync } = useDeviceManagerSetDeviceForm()
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const [applying, setApplying] = useState(false)
  const asked = useRef(0)
  const ask = useRef(mutateAsync)
  ask.current = mutateAsync
  const readAgain = useRef(onReadAgain)
  readAgain.current = onReadAgain
  const sending = useRef(false)

  const judge = useCallback(async (): Promise<void> => {
    asked.current += 1
    const mine = asked.current
    setPhase({ kind: 'loading' })
    const next = await ask
      .current({ deviceId, key: target.key, dryRun: true })
      .then((result): Phase => ({ kind: 'preview', preview: previewOf(result) }))
      .catch((err: unknown): Phase => ({ kind: 'unread', message: messageOf(err) }))
    if (mine !== asked.current) return
    setPhase(next)
    if (next.kind === 'preview' && next.preview.result.status === 'refused') readAgain.current()
  }, [deviceId, target.key])

  useEffect(() => {
    void judge()
    return () => {
      asked.current += 1
    }
  }, [judge])

  const preview = phase.kind === 'preview' ? phase.preview : null
  const possible = preview !== null && preview.refusals.length === 0
  const name = names.formName(target)
  const view = possible ? changeView(preview.result) : null

  const apply = async (): Promise<void> => {
    if (preview === null || !possible || sending.current) return
    sending.current = true
    setApplying(true)
    try {
      const { stamp } = preview.result
      const result = await mutateAsync({ deviceId, key: target.key, dryRun: false, stamp })
      if (result.status === 'applied' || result.status === 'pending') {
        onChanged(result)
        return
      }
      setPhase({ kind: 'preview', preview: previewOf(result) })
      onReadAgain()
    } catch (err: unknown) {
      setPhase({ kind: 'unanswered', message: messageOf(err) })
      onReadAgain()
    } finally {
      sending.current = false
      setApplying(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !applying) onClose()
      }}
    >
      <DialogContent
        width="form"
        placement="sheet-on-mobile"
        // A long preview scrolls between the title and the buttons; a short answer keeps its own height.
        scroll={view === null ? 'content' : 'body'}
        data-testid="device-form-dialog"
        // The browser closes a dialog on Escape by itself; not while the change is being made.
        onCancel={(event) => {
          if (applying) event.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('device.forms.dialog.title', { device: deviceName, name })}</DialogTitle>
          <DialogDescription>{t('device.forms.dialog.subtitle')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {phase.kind === 'loading' && (
            <div role="status" className="space-y-2" data-testid="device-form-checking">
              <p className="text-xs text-foreground-subtle">{t('device.forms.dialog.checking')}</p>
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          )}
          {phase.kind === 'unread' && (
            <ErrorBox title={t('device.forms.dialog.unread')} message={phase.message} />
          )}
          {phase.kind === 'unanswered' && (
            <ErrorBox title={t('device.forms.dialog.unanswered')} message={phase.message} />
          )}
          {preview?.replaced === true && (
            <ErrorBox
              variant="warning"
              title={t('device.forms.dialog.replacedTitle')}
              message={t('device.forms.dialog.replaced')}
            />
          )}
          {preview !== null && !possible && (
            <RefusalBox
              title={t('device.forms.dialog.refused')}
              refusals={preview.refusals}
              names={names}
            />
          )}
          {view !== null && (
            <FormChangeDetails view={view} deviceName={deviceName} target={name} names={names} />
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" size="md" disabled={applying} onClick={onClose}>
            {t(possible ? 'common.cancel' : 'common.close')}
          </Button>
          {phase.kind !== 'loading' && !possible && (
            <Button size="md" onClick={() => void judge()}>
              {t('device.forms.dialog.checkAgain')}
            </Button>
          )}
          {(phase.kind === 'loading' || possible) && (
            <Button
              size="md"
              variant={view?.absorbs === true ? 'danger' : 'primary'}
              disabled={!possible || applying}
              aria-busy={applying ? true : undefined}
              onClick={() => void apply()}
            >
              {applying && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              {t(applying ? 'device.forms.dialog.applying' : 'device.forms.dialog.confirm')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
