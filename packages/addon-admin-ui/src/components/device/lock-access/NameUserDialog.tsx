/**
 * "Who is this?" for one user of a lock (planning#1683): a household account, whose name is then
 * followed, or a typed name. Nothing is written to the lock. Saved on the button, never on a pick.
 */
import type { LockUserAssignment } from '@dominevo/types'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  deviceOwnerLabel,
  FormField,
  Input,
  Select,
  useUserManagementListUsers,
} from '@dominevo/ui-library'
import { Loader2 } from 'lucide-react'
import { type ReactElement, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { assignmentOf, choiceOf, type NameChoice, PERSON_NAME_MAX } from './lock-naming-model'

const OTHER = '__other__'
const ACCOUNT_PREFIX = 'account:'

function choiceValue(choice: NameChoice): string {
  if (choice.kind === 'account') return `${ACCOUNT_PREFIX}${choice.accountId}`
  return choice.kind === 'name' ? OTHER : ''
}

export interface NameUserDialogProps {
  /** "User N", or the name it has now. */
  readonly userName: string
  /** When and how this user last operated the lock, in words. */
  readonly activity: string
  readonly assignment: LockUserAssignment | null
  /** Reports its own refusal or failure. */
  readonly onSubmit: (assignment: LockUserAssignment) => Promise<void>
  readonly onClose: () => void
}

export function NameUserDialog({
  userName,
  activity,
  assignment,
  onSubmit,
  onClose,
}: NameUserDialogProps): ReactElement {
  const { t } = useTranslation()
  const accounts = useUserManagementListUsers()
  const [choice, setChoice] = useState<NameChoice>(() => choiceOf(assignment))
  const [busy, setBusy] = useState(false)
  const next = assignmentOf(choice)

  async function submit(): Promise<void> {
    if (next === null || busy) return
    setBusy(true)
    try {
      await onSubmit(next)
    } finally {
      setBusy(false)
      onClose()
    }
  }

  function pick(value: string): void {
    if (value.startsWith(ACCOUNT_PREFIX)) {
      setChoice({ kind: 'account', accountId: value.slice(ACCOUNT_PREFIX.length) })
    } else {
      setChoice(value === OTHER ? { kind: 'name', text: '' } : { kind: 'none' })
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent width="sm" placement="sheet-on-mobile" data-testid="lock-name-dialog">
        <DialogHeader>
          <DialogTitle>{t('lockAccess.who.title', { name: userName })}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <p className="text-xs text-foreground-muted">{activity}</p>
          <FormField
            label={t('lockAccess.who.person')}
            description={t('lockAccess.who.personHint')}
            error={accounts.isError ? t('lockAccess.who.accountsFailed') : undefined}
          >
            <Select
              aria-label={t('lockAccess.who.person')}
              value={choiceValue(choice)}
              disabled={busy}
              onChange={(e) => pick(e.target.value)}
              data-testid="lock-name-person"
              options={[
                { value: '', label: t('lockAccess.who.pick') },
                ...(accounts.data ?? []).map((u) => ({
                  value: `${ACCOUNT_PREFIX}${u.id}`,
                  label: deviceOwnerLabel(u),
                })),
                { value: OTHER, label: t('lockAccess.who.other') },
              ]}
            />
          </FormField>
          {choice.kind === 'name' && (
            <FormField label={t('lockAccess.name.label')}>
              <Input
                value={choice.text}
                maxLength={PERSON_NAME_MAX}
                disabled={busy}
                autoComplete="off"
                data-testid="lock-name-text"
                onChange={(e) => setChoice({ kind: 'name', text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit()
                }}
              />
            </FormField>
          )}
        </DialogBody>
        <DialogFooter>
          <Button size="sm" variant="ghost" type="button" disabled={busy} onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            size="sm"
            type="button"
            disabled={next === null || busy}
            data-testid="lock-name-confirm"
            onClick={() => void submit()}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
