/**
 * The PIN entry of a lock user. The PIN is a secret (planning#1234): it lives in this
 * component's state only while the operator types, is cleared the moment it is handed to
 * `onSubmit`, is never echoed back, never stored and never put in a message.
 */
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  PasswordInput,
} from '@dominevo/ui-library'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { pinProblem, type PinProblem } from './lock-access-model'

const PROBLEM_KEY: Readonly<Record<PinProblem, string>> = {
  'not-digits': 'lockAccess.pin.notDigits',
  length: 'lockAccess.pin.length',
}

export interface SetPinDialogProps {
  /** What the dialog names: the user's name or "User N". */
  readonly userName: string
  /** Writes the PIN to the lock and reports its own refusal or failure. Receives the value once; the dialog keeps no copy. */
  readonly onSubmit: (pin: string) => Promise<void>
  readonly onClose: () => void
}

export function SetPinDialog({ userName, onSubmit, onClose }: SetPinDialogProps) {
  const { t } = useTranslation()
  const [pin, setPin] = useState('')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const problem = pin === '' ? null : pinProblem(pin)
  const ready = pin !== '' && problem === null && !busy

  async function submit(): Promise<void> {
    if (!ready) return
    const value = pin
    // Gone from state BEFORE the call: a failure or a refusal never leaves it behind.
    setPin('')
    setShown(false)
    setBusy(true)
    try {
      await onSubmit(value)
    } catch {
      // `onSubmit` reports its own failure (the tab's notice); the dialog must not rethrow
      // anything that could carry the PIN.
    } finally {
      setBusy(false)
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent width="sm" placement="sheet-on-mobile" data-testid="lock-pin-dialog">
        <DialogHeader>
          <DialogTitle>{t('lockAccess.pin.title', { name: userName })}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <FormField
            label={t('lockAccess.pin.label')}
            description={t('lockAccess.pin.hint')}
            error={problem === null ? undefined : t(PROBLEM_KEY[problem])}
          >
            <PasswordInput
              value={pin}
              onValueChange={setPin}
              shown={shown}
              onToggleShown={() => setShown(!shown)}
              hideToggle
              autoComplete="off"
              inputMode="numeric"
              maxLength={10}
              disabled={busy}
              data-testid="lock-pin-input"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submit()
              }}
            />
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button size="sm" variant="ghost" type="button" disabled={busy} onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            size="sm"
            type="button"
            disabled={!ready}
            data-testid="lock-pin-confirm"
            onClick={() => void submit()}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t('lockAccess.pin.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
