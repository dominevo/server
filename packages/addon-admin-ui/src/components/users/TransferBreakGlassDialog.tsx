import type { SafeUser } from '@dominevo/types'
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
  Select,
  useUserManagementTransferBreakGlass,
} from '@dominevo/ui-library'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { userErrorText } from '../../lib/user-error-text'
import { breakGlassTargets, userLabel } from './user-row-model'

interface TransferBreakGlassDialogProps {
  readonly users: readonly SafeUser[]
  readonly onClose: () => void
  /** The role moved: refresh the list. */
  readonly onDone: () => void
}

/** Pick an eligible administrator, re-enter YOUR password, confirm. Server refusals show inline. */
export function TransferBreakGlassDialog({
  users,
  onClose,
  onDone,
}: TransferBreakGlassDialogProps) {
  const { t } = useTranslation()
  const targets = breakGlassTargets(users)
  const [toUserId, setToUserId] = useState('')
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mutation = useUserManagementTransferBreakGlass()
  const ready = toUserId !== '' && password !== '' && !mutation.isPending

  async function confirmMove(): Promise<void> {
    setError(null)
    try {
      await mutation.mutateAsync({ toUserId, password })
      onDone()
      onClose()
    } catch (err: unknown) {
      setError(userErrorText(err, t))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="sm" placement="sheet-on-mobile" data-testid="breakglass-dialog">
        <DialogHeader>
          <DialogTitle>
            {t('admin.system.users.breakGlassMoveTitle', 'Move the emergency role')}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {targets.length === 0 ? (
            <p className="text-xs text-foreground-muted" data-testid="breakglass-no-targets">
              {t(
                'admin.system.users.breakGlassNoTargets',
                'No other enabled administrator with a password can take the role.',
              )}
            </p>
          ) : (
            <>
              <FormField
                label={t('admin.system.users.breakGlassNewHolder', 'New emergency administrator')}
              >
                <Select
                  value={toUserId}
                  onChange={(e) => setToUserId(e.target.value)}
                  placeholder={t('admin.system.users.breakGlassPick', 'Choose a user')}
                  options={targets.map((u) => ({ value: u.id, label: userLabel(u) }))}
                  data-testid="breakglass-target"
                />
              </FormField>
              <FormField
                label={t('admin.system.users.breakGlassYourPassword', 'Your password')}
                description={t(
                  'admin.system.users.breakGlassYourPasswordHint',
                  'Enter your own password to confirm.',
                )}
              >
                <PasswordInput
                  value={password}
                  onValueChange={setPassword}
                  shown={shown}
                  onToggleShown={() => setShown(!shown)}
                  autoComplete="current-password"
                  data-testid="breakglass-password"
                />
              </FormField>
            </>
          )}
          {error !== null && (
            <div
              role="alert"
              data-testid="breakglass-error"
              className="rounded-md border border-danger/20 bg-danger/10 px-3 py-2 text-xs text-danger"
            >
              {error}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button size="sm" variant="ghost" type="button" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            size="sm"
            type="button"
            disabled={!ready}
            data-testid="breakglass-confirm"
            onClick={() => void confirmMove()}
          >
            {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t('admin.system.users.breakGlassConfirm', 'Move role')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
